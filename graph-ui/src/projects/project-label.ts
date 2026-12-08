/**
 * Short project names for tight places, such as the project switcher in the header.
 *
 * The server names a project after its folder path: /home/user/cbm/codebase-memory-mcp
 * is stored as "home-user-cbm-codebase-memory-mcp". The switcher is about 250px wide, so
 * it showed "home-user-cbm-code…": the start of the path, and never the folder that tells
 * one project from another. The short name is that folder.
 */

/** The last folder of a path: "/home/user/cbm/codebase-memory-mcp" → "codebase-memory-mcp". */
export function folderName(path: string): string {
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
}

/** Lower-case letters and digits joined by "-", so "My App" and "my-app" compare equal. */
const loose = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * The name to show for a project: its folder when the stored name was made from the
 * folder's path, otherwise the stored name. A name given by hand ("backend-v2" for
 * /repos/backend) stays as it is, and so does the name of a project whose folder is unknown.
 */
export function projectShortName(name: string, rootPath?: string): string {
    const folder = rootPath ? folderName(rootPath) : '';
    const key = loose(folder);
    const stored = loose(name);
    // The folder must be the whole last part of the name: "myapp" is not made from a folder "app".
    return key && (stored === key || stored.endsWith(`-${key}`)) ? folder : name;
}
