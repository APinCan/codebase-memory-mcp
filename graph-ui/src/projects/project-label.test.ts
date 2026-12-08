import { describe, expect, it } from 'vitest';
import { folderName, projectShortName } from './project-label';

describe('short project names', () => {
    it('shows the folder when the stored name was made from the folder path', () => {
        expect(projectShortName('home-user-cbm-codebase-memory-mcp', '/home/user/cbm/codebase-memory-mcp')).toBe('codebase-memory-mcp');
        // Unsafe characters become "-" in the stored name; the folder keeps its own spelling.
        expect(projectShortName('Users-me-My-App', '/Users/me/My App/')).toBe('My App');
        expect(projectShortName('C-repos-api', 'C:\\repos\\api')).toBe('api');
    });
    it('keeps a name given by hand, a name without a known folder, and a name that only ends in the same letters', () => {
        expect(projectShortName('backend-v2', '/repos/backend')).toBe('backend-v2');
        expect(projectShortName('home-user-cbm-codebase-memory-mcp')).toBe('home-user-cbm-codebase-memory-mcp');
        expect(projectShortName('home-user-myapp', '/home/user/app')).toBe('home-user-myapp');
        // A folder without letters or digits gives nothing to compare.
        expect(projectShortName('home-e697a5', '/home/日')).toBe('home-e697a5');
    });
    it('takes the last folder of a path', () => {
        expect(folderName('/home/user/cbm/codebase-memory-mcp/')).toBe('codebase-memory-mcp');
        expect(folderName('')).toBe('');
    });
});
