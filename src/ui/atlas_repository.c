/* Semantic repository map, independent of the rendering/layout node budget. */
#include "ui/atlas.h"
#include "foundation/json_writer.h"
#include <sqlite3.h>
#include <yyjson/yyjson.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define MAP_LABELS \
    "('File','Module','Function','Method','Class','Interface','Struct','Enum','Route')"
#define MAP_RELATIONS "('CALLS','IMPORTS','USAGE','INHERITS','IMPLEMENTS','DATA_FLOWS')"
/* The map keeps at most this many nodes; the rest are counted but not sent. */
#define MAP_NODE_LIMIT 20000
/* Symbols that can end a map line: MAP_LABELS without routes, which have no file. */
#define MAP_LINK_LABELS "('File','Module','Function','Method','Class','Interface','Struct','Enum')"
/* Past this many rows a count table is marked incomplete and left empty. */
#define MAP_FILE_LINK_LIMIT 200000
#define MAP_EXTERNAL_LINK_LIMIT 50000

/*
 * Which nodes the map keeps when the project has more than the limit (?2).
 *
 * Taking the first N by path filled the sample with the alphabetically early
 * folders and left later ones (src/store, tests, ...) with no nodes at all, so
 * the map drew them as empty. Instead the nodes take turns:
 *   - between top-level folders: every folder gives one node per round, so a
 *     small folder keeps all of its nodes and big folders share the rest;
 *   - between the files of a folder: every file gives its first node before
 *     any file gives its second, so every file is represented early;
 *   - inside a file: the Module (whose line range measures the file) first,
 *     then the File node, types and routes, then functions in source order.
 * Ties fall back to the id, so the same index always yields the same sample.
 */
#define MAP_SELECTED                                                                \
    "WITH candidates AS (SELECT id,coalesce(file_path,'') AS path,"                 \
    "CASE WHEN instr(coalesce(file_path,''),'/')>0 "                                \
    "THEN substr(file_path,1,instr(file_path,'/')-1) ELSE '' END AS folder,"        \
    "row_number() OVER (PARTITION BY file_path ORDER BY CASE label "                \
    "WHEN 'Module' THEN 0 WHEN 'File' THEN 1 WHEN 'Function' THEN 3 WHEN 'Method' " \
    "THEN 3 ELSE 2 END,start_line,id) AS file_turn "                                \
    "FROM nodes WHERE project=?1 AND label IN " MAP_LABELS "),"                     \
    "ranked AS (SELECT id,folder,row_number() OVER (PARTITION BY folder "           \
    "ORDER BY file_turn,path,id) AS folder_turn FROM candidates) "                  \
    "SELECT id FROM ranked ORDER BY folder_turn,folder,id LIMIT ?2"

static void map_text(yyjson_mut_doc *doc, yyjson_mut_val *obj, const char *key, sqlite3_stmt *st,
                     int col) {
    const char *value = (const char *)sqlite3_column_text(st, col);
    if (value && *value)
        yyjson_mut_obj_add_strcpy(doc, obj, key, value);
}

/*
 * Runs a counting query whose rows are three texts and a count, and adds them to
 * the map as key: [[text, text, text, count], ...] and complete_key: true.
 *
 * A project with more than `limit` rows gets an empty table and
 * complete_key: false, so the client never mistakes a cut table for the whole
 * index; it then falls back to what the sample shows. Both keys must be string
 * literals: the JSON document keeps the pointers, not copies.
 */
static bool map_add_count_table(sqlite3 *db, yyjson_mut_doc *doc, yyjson_mut_val *root,
                                const char *project, const char *sql, const char *key,
                                const char *complete_key, int limit) {
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(db, sql, -1, &st, NULL) != SQLITE_OK)
        return false;
    sqlite3_bind_text(st, 1, project, -1, SQLITE_STATIC);
    sqlite3_bind_int(st, 2, limit + 1);
    yyjson_mut_val *table = yyjson_mut_arr(doc);
    int rows = 0;
    int rc;
    while ((rc = sqlite3_step(st)) == SQLITE_ROW && ++rows <= limit) {
        yyjson_mut_val *row = yyjson_mut_arr(doc);
        for (int col = 0; col < 3; col++)
            yyjson_mut_arr_add_strcpy(doc, row, (const char *)sqlite3_column_text(st, col));
        yyjson_mut_arr_add_int(doc, row, sqlite3_column_int64(st, 3));
        yyjson_mut_arr_append(table, row);
    }
    sqlite3_finalize(st);
    /* SQLITE_ROW here means the loop stopped at the limit: more rows remain. */
    if (rc != SQLITE_DONE && rc != SQLITE_ROW)
        return false;
    bool complete = rc == SQLITE_DONE;
    yyjson_mut_obj_add_val(doc, root, key, complete ? table : yyjson_mut_arr(doc));
    yyjson_mut_obj_add_bool(doc, root, complete_key, complete);
    return true;
}

/*
 * Every relationship the map can draw, counted per pair of files over the whole
 * index: "file_links" rows of [source file, target file, type, count].
 *
 * The nodes and edges of the map are a sample (MAP_NODE_LIMIT), so counting the
 * map's lines from them undercounts, and by a different amount after every
 * reindex. These counts are not sampled. Relationships inside one file never
 * join two parts of the map and are left out.
 */
static bool map_add_file_links(sqlite3 *db, yyjson_mut_doc *doc, yyjson_mut_val *root,
                               const char *project) {
    return map_add_count_table(db, doc, root, project,
                               "SELECT s.file_path,t.file_path,e.type,count(*) FROM edges e "
                               "JOIN nodes s ON s.id=e.source_id JOIN nodes t ON t.id=e.target_id "
                               "WHERE e.project=?1 AND e.type IN " MAP_RELATIONS
                               " AND s.label IN " MAP_LINK_LABELS " AND t.label IN " MAP_LINK_LABELS
                               " AND coalesce(s.file_path,'')<>'' "
                               "AND coalesce(t.file_path,'')<>'' AND s.file_path<>t.file_path "
                               "GROUP BY s.file_path,t.file_path,e.type ORDER BY 1,2,3 LIMIT ?2",
                               "file_links", "file_links_complete", MAP_FILE_LINK_LIMIT);
}

/*
 * What the code reaches outside the repository, counted per source file over
 * the whole index: "external_links" rows of [source file, kind, name, count].
 *
 *   program  a program it runs        (SPAWNS -> Process, e.g. "git")
 *   env      an environment variable  (CONFIGURES -> EnvVar, e.g. "HOME")
 *   request  a network address        (HTTP_CALLS / GRAPHQL_CALLS -> Route)
 *   image    a container image        (DEPENDS_ON / USAGE -> Image, e.g. "ubuntu")
 *   library  a library it imports     (the File node's "libraries", e.g. "stdio.h",
 *                                      "react"; count 1 per importing file)
 *
 * These targets have no file of their own, so the map's nodes and file_links
 * never include them.
 */
static bool map_add_external_links(sqlite3 *db, yyjson_mut_doc *doc, yyjson_mut_val *root,
                                   const char *project) {
    return map_add_count_table(
        db, doc, root, project,
        "SELECT file,kind,name,sum(uses) FROM ("
        "SELECT s.file_path AS file,CASE t.label WHEN 'Process' THEN 'program' WHEN 'EnvVar' "
        "THEN 'env' WHEN 'Route' THEN 'request' ELSE 'image' END AS kind,t.name AS name,1 AS uses "
        "FROM edges e JOIN nodes s ON s.id=e.source_id JOIN nodes t ON t.id=e.target_id "
        "WHERE e.project=?1 AND coalesce(s.file_path,'')<>'' AND coalesce(t.name,'')<>'' AND ("
        "(e.type='SPAWNS' AND t.label='Process') OR (e.type='CONFIGURES' AND t.label='EnvVar') "
        "OR (e.type IN ('HTTP_CALLS','GRAPHQL_CALLS') AND t.label='Route') "
        "OR (e.type IN ('DEPENDS_ON','USAGE') AND t.label='Image')) "
        "UNION ALL SELECT f.file_path,'library',lib.value,1 "
        "FROM nodes f, json_each(f.properties,'$.libraries') lib "
        "WHERE f.project=?1 AND f.label='File' AND coalesce(f.file_path,'')<>'' "
        "AND json_valid(f.properties) AND coalesce(lib.value,'')<>'') "
        "GROUP BY 1,2,3 ORDER BY 1,2,3 LIMIT ?2",
        "external_links", "external_links_complete", MAP_EXTERNAL_LINK_LIMIT);
}

char *cbm_atlas_repository_json(cbm_store_t *store, const char *project) {
    return cbm_atlas_repository_json_limited(store, project, MAP_NODE_LIMIT);
}

char *cbm_atlas_repository_json_limited(cbm_store_t *store, const char *project, int max_nodes) {
    sqlite3 *db = cbm_store_get_db(store);
    if (!db || !project || max_nodes < 1)
        return NULL;
    /* Counts, edges, source locations and generation describe one WAL snapshot. */
    if (sqlite3_exec(db, "BEGIN", NULL, NULL, NULL) != SQLITE_OK)
        return NULL;
    yyjson_mut_doc *doc = yyjson_mut_doc_new(NULL);
    if (!doc) {
        sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
        return NULL;
    }
    yyjson_mut_val *root = yyjson_mut_obj(doc);
    yyjson_mut_val *nodes = yyjson_mut_arr(doc), *edges = yyjson_mut_arr(doc);
    yyjson_mut_doc_set_root(doc, root);
    yyjson_mut_obj_add_strcpy(doc, root, "project", project);
    yyjson_mut_obj_add_val(doc, root, "nodes", nodes);
    yyjson_mut_obj_add_val(doc, root, "edges", edges);
    yyjson_mut_obj_add_str(doc, root, "node_scope",
                           "files, modules, callables, types and routes; variables omitted");
    sqlite3_stmt *st = NULL;
    if (sqlite3_prepare_v2(
            db,
            "SELECT indexed_at,(SELECT count(*) FROM nodes WHERE project=?1 AND label "
            "IN " MAP_LABELS "),"
            "(SELECT count(*) FROM edges WHERE project=?1 AND type IN " MAP_RELATIONS "),"
            "(SELECT count(*) FROM nodes WHERE project=?1) FROM projects WHERE name=?1",
            -1, &st, NULL) != SQLITE_OK)
        goto fail;
    sqlite3_bind_text(st, 1, project, -1, SQLITE_STATIC);
    if (sqlite3_step(st) != SQLITE_ROW)
        goto fail;
    map_text(doc, root, "indexed_at", st, 0);
    int64_t total_nodes = sqlite3_column_int64(st, 1), total_edges = sqlite3_column_int64(st, 2);
    yyjson_mut_obj_add_int(doc, root, "total_nodes", total_nodes);
    yyjson_mut_obj_add_int(doc, root, "total_edges", total_edges);
    yyjson_mut_obj_add_int(doc, root, "indexed_total_nodes", sqlite3_column_int64(st, 3));
    sqlite3_finalize(st);
    st = NULL;
    char generation[128] = {0};
    cbm_store_generation(store, generation, sizeof(generation));
    yyjson_mut_obj_add_strcpy(doc, root, "generation", generation);
    if (sqlite3_prepare_v2(db,
                           "SELECT id,label,name,qualified_name,file_path,start_line,end_line,"
                           "substr(json_extract(properties,'$.docstring'),1,280),"
                           "coalesce(json_extract(properties,'$.is_entry_point'),json_extract("
                           "properties,'$.is_entry'),0),"
                           "coalesce(json_extract(properties,'$.is_test'),0),"
                           "coalesce(json_extract(properties,'$.is_exported'),0) "
                           "FROM nodes WHERE id IN (" MAP_SELECTED ") ORDER BY file_path,id",
                           -1, &st, NULL) != SQLITE_OK)
        goto fail;
    sqlite3_bind_text(st, 1, project, -1, SQLITE_STATIC);
    sqlite3_bind_int(st, 2, max_nodes);
    int rc;
    while ((rc = sqlite3_step(st)) == SQLITE_ROW) {
        yyjson_mut_val *node = yyjson_mut_obj(doc);
        yyjson_mut_obj_add_int(doc, node, "id", sqlite3_column_int64(st, 0));
        map_text(doc, node, "label", st, 1);
        map_text(doc, node, "name", st, 2);
        map_text(doc, node, "qualified_name", st, 3);
        const char *qualified_name = (const char *)sqlite3_column_text(st, 3);
        if (qualified_name)
            yyjson_mut_obj_add_strcpy(doc, node, "package_name", cbm_qn_to_package(qualified_name));
        map_text(doc, node, "file_path", st, 4);
        yyjson_mut_obj_add_int(doc, node, "start_line", sqlite3_column_int64(st, 5));
        yyjson_mut_obj_add_int(doc, node, "end_line", sqlite3_column_int64(st, 6));
        map_text(doc, node, "docstring", st, 7);
        yyjson_mut_obj_add_bool(doc, node, "is_entry", sqlite3_column_int(st, 8) != 0);
        yyjson_mut_obj_add_bool(doc, node, "is_test", sqlite3_column_int(st, 9) != 0);
        yyjson_mut_obj_add_bool(doc, node, "is_exported", sqlite3_column_int(st, 10) != 0);
        yyjson_mut_arr_add_val(nodes, node);
    }
    if (rc != SQLITE_DONE)
        goto fail;
    sqlite3_finalize(st);
    st = NULL;
    if (sqlite3_prepare_v2(
            db,
            "WITH selected AS (" MAP_SELECTED ") "
            "SELECT id,source_id,target_id,type,json_extract(properties,'$.line'),"
            "CASE WHEN json_type(properties,'$.strategy')='text' THEN "
            "json_extract(properties,'$.strategy') END,"
            "CASE WHEN json_type(properties,'$.confidence') IN ('integer','real') THEN "
            "json_extract(properties,'$.confidence') END FROM edges "
            "WHERE project=?1 AND type IN " MAP_RELATIONS
            " AND source_id IN selected AND target_id IN selected "
            "ORDER BY id LIMIT 100001",
            -1, &st, NULL) != SQLITE_OK)
        goto fail;
    sqlite3_bind_text(st, 1, project, -1, SQLITE_STATIC);
    sqlite3_bind_int(st, 2, max_nodes);
    int count = 0;
    while ((rc = sqlite3_step(st)) == SQLITE_ROW) {
        if (++count > 100000)
            break;
        yyjson_mut_val *edge = yyjson_mut_obj(doc);
        yyjson_mut_obj_add_int(doc, edge, "id", sqlite3_column_int64(st, 0));
        yyjson_mut_obj_add_int(doc, edge, "source", sqlite3_column_int64(st, 1));
        yyjson_mut_obj_add_int(doc, edge, "target", sqlite3_column_int64(st, 2));
        map_text(doc, edge, "type", st, 3);
        if (sqlite3_column_type(st, 4) != SQLITE_NULL)
            yyjson_mut_obj_add_int(doc, edge, "line", sqlite3_column_int64(st, 4));
        map_text(doc, edge, "strategy", st, 5);
        if (sqlite3_column_type(st, 6) != SQLITE_NULL && isfinite(sqlite3_column_double(st, 6)))
            yyjson_mut_obj_add_real(doc, edge, "confidence", sqlite3_column_double(st, 6));
        yyjson_mut_arr_add_val(edges, edge);
    }
    if (rc != SQLITE_DONE && count <= 100000)
        goto fail;
    sqlite3_finalize(st);
    st = NULL;
    yyjson_mut_obj_add_bool(doc, root, "nodes_truncated", total_nodes > max_nodes);
    yyjson_mut_obj_add_bool(doc, root, "edges_truncated",
                            count > 100000 || total_edges > (int64_t)yyjson_mut_arr_size(edges));
    yyjson_mut_obj_add_str(
        doc, root, "edge_scope",
        "recorded relation types between retained semantic nodes; other endpoints omitted");
    if (!map_add_file_links(db, doc, root, project) ||
        !map_add_external_links(db, doc, root, project))
        goto fail;
    if (sqlite3_exec(db, "COMMIT", NULL, NULL, NULL) != SQLITE_OK)
        goto fail;
    char *json = yyjson_mut_write_opts(doc, 0, cbm_json_writer_allocator(), NULL, NULL);
    yyjson_mut_doc_free(doc);
    return json;
fail:
    sqlite3_finalize(st);
    sqlite3_exec(db, "ROLLBACK", NULL, NULL, NULL);
    yyjson_mut_doc_free(doc);
    return NULL;
}
