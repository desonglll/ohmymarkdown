import { describe, expect, test } from 'bun:test';
import type { MarkdownDocument } from '../../types';
import {
  buildWorkspaceFileTree,
  computeMovedFolderPath,
  computeRenamedFolderPath,
  docNodeId,
  folderNodeId,
  joinFolderPath,
  TREE_ROOT_ID,
} from '../fileTreeModel';

function makeDoc(
  id: string,
  title: string,
  folder: string,
  tags: string[] = []
): MarkdownDocument {
  return {
    id,
    title,
    content: `# ${title}`,
    folder,
    tags,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('VSCode Hierarchical File Tree Model', () => {
  test('synthesizes nested ancestor folders, sorts folders before files, and computes recursive counts', () => {
    const docs = [
      makeDoc('d1', 'Zeta.md', 'Engineering/Backend/Auth'),
      makeDoc('d2', 'Alpha.md', 'Engineering/Backend'),
      makeDoc('d3', 'Readme.md', ''),
    ];
    const tree = buildWorkspaceFileTree(docs, ['Engineering/Frontend', 'Notes']);

    const root = tree.nodes[TREE_ROOT_ID];
    expect(root.kind).toBe('root');
    if (root.kind === 'root') {
      // Folders first (Engineering, Notes), then root file (Readme)
      expect(root.children).toEqual([
        folderNodeId('Engineering'),
        folderNodeId('Notes'),
        docNodeId('d3'),
      ]);
    }

    const eng = tree.nodes[folderNodeId('Engineering')];
    expect(eng.kind).toBe('folder');
    if (eng.kind === 'folder') {
      expect(eng.docCount).toBe(2);
      expect(eng.children).toEqual([
        folderNodeId('Engineering/Backend'),
        folderNodeId('Engineering/Frontend'),
      ]);
    }

    const backend = tree.nodes[folderNodeId('Engineering/Backend')];
    expect(backend.kind).toBe('folder');
    if (backend.kind === 'folder') {
      expect(backend.docCount).toBe(2);
      expect(backend.children).toEqual([
        folderNodeId('Engineering/Backend/Auth'),
        docNodeId('d2'),
      ]);
    }
  });

  test('prevents folder cycles on drag-move and preserves parent path on rename', () => {
    expect(joinFolderPath('Engineering/Backend', 'Auth')).toBe(
      'Engineering/Backend/Auth'
    );
    expect(computeRenamedFolderPath('Engineering/Backend', 'Core')).toBe(
      'Engineering/Core'
    );
    expect(computeMovedFolderPath('Engineering/Backend', 'Archive')).toBe(
      'Archive/Backend'
    );
    expect(computeMovedFolderPath('Engineering/Backend', '')).toBe('Backend');
    // Cannot move a folder into itself or its own descendant!
    expect(computeMovedFolderPath('Engineering', 'Engineering')).toBeNull();
    expect(
      computeMovedFolderPath('Engineering', 'Engineering/Backend/Auth')
    ).toBeNull();
    // Moving into its current parent is a no-op
    expect(computeMovedFolderPath('Engineering/Backend', 'Engineering')).toBeNull();
  });

  test('filters by search query and auto-expands matching ancestor folders', () => {
    const docs = [
      makeDoc('d1', 'Kubernetes Guide.md', 'Ops/Cloud/K8s', ['devops']),
      makeDoc('d2', 'Recipe.md', 'Life', ['food']),
    ];
    const tree = buildWorkspaceFileTree(docs, ['Ops/Cloud/K8s', 'Life'], {
      searchQuery: 'kubernetes',
    });
    expect(tree.totalVisibleDocs).toBe(1);
    expect(tree.allFolderPaths).toEqual(['Ops', 'Ops/Cloud', 'Ops/Cloud/K8s']);
    expect(tree.filterExpandedIds).toContain(folderNodeId('Ops'));
    expect(tree.filterExpandedIds).toContain(folderNodeId('Ops/Cloud'));
    expect(tree.filterExpandedIds).toContain(folderNodeId('Ops/Cloud/K8s'));
  });
});
