import type { MarkdownDocument } from '../types';
import {
  isSubpageDocument,
  isSubpageFolder,
} from '../editor/subpages/subpageModel';

export const TREE_ROOT_ID = '__root__';
export const FOLDER_NODE_PREFIX = 'folder:';
export const DOC_NODE_PREFIX = 'doc:';

export type FileTreeNode =
  | {
      id: typeof TREE_ROOT_ID;
      kind: 'root';
      name: string;
      children: string[];
    }
  | {
      id: string;
      kind: 'folder';
      /** Full normalized slash path, e.g. "Engineering/Backend/Auth" */
      folderPath: string;
      /** Leaf folder name, e.g. "Auth" */
      name: string;
      parentPath: string;
      children: string[];
      /** Total documents recursively inside this folder */
      docCount: number;
    }
  | {
      id: string;
      kind: 'doc';
      docId: string;
      /** Display name without trailing .md */
      name: string;
      folderPath: string;
      doc: MarkdownDocument;
    };

export interface WorkspaceFileTree {
  nodes: Record<string, FileTreeNode>;
  allFolderPaths: string[];
  /** Folder node IDs that should be auto-expanded when filtering */
  filterExpandedIds: string[];
  totalVisibleDocs: number;
}

export function folderNodeId(folderPath: string): string {
  return `${FOLDER_NODE_PREFIX}${folderPath}`;
}

export function docNodeId(docId: string): string {
  return `${DOC_NODE_PREFIX}${docId}`;
}

export function normalizeFolderPath(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/')
    .slice(0, 160);
}

export function getFolderParentPath(folderPath: string): string {
  const norm = normalizeFolderPath(folderPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

export function getFolderBaseName(folderPath: string): string {
  const norm = normalizeFolderPath(folderPath);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

export function joinFolderPath(parentPath: string, childName: string): string {
  const cleanChild = normalizeFolderPath(childName);
  if (!cleanChild) return '';
  const cleanParent = normalizeFolderPath(parentPath);
  return normalizeFolderPath(cleanParent ? `${cleanParent}/${cleanChild}` : cleanChild);
}

export function getAncestorFolderPaths(folderPath: string): string[] {
  const norm = normalizeFolderPath(folderPath);
  if (!norm) return [];
  const parts = norm.split('/');
  const out: string[] = [];
  let acc = '';
  for (const seg of parts) {
    acc = acc ? `${acc}/${seg}` : seg;
    out.push(acc);
  }
  return out;
}

export function isSameOrDescendantFolder(
  candidatePath: string,
  sourceFolderPath: string
): boolean {
  const cand = normalizeFolderPath(candidatePath);
  const src = normalizeFolderPath(sourceFolderPath);
  if (!src) return false;
  return cand === src || cand.startsWith(`${src}/`);
}

/**
 * Renames a folder in-place while preserving its parent directory unless the
 * user explicitly enters a full slash-delimited path.
 */
export function computeRenamedFolderPath(
  sourceFolderPath: string,
  rawNewName: string
): string | null {
  const src = normalizeFolderPath(sourceFolderPath);
  const cleaned = normalizeFolderPath(rawNewName);
  if (!src || !cleaned) return null;
  const next = rawNewName.includes('/')
    ? cleaned
    : joinFolderPath(getFolderParentPath(src), cleaned);
  if (!next || next === src || isSameOrDescendantFolder(next, src)) {
    return null;
  }
  return next;
}

/**
 * Computes the destination path when dragging `sourceFolderPath` into
 * `targetParentPath` (pass `""` to move to workspace root).
 * Returns `null` if the move is a no-op or would create a parent-into-child cycle.
 */
export function computeMovedFolderPath(
  sourceFolderPath: string,
  targetParentPath: string
): string | null {
  const src = normalizeFolderPath(sourceFolderPath);
  const targetParent = normalizeFolderPath(targetParentPath);
  if (!src) return null;
  if (targetParent && isSameOrDescendantFolder(targetParent, src)) {
    return null;
  }
  const baseName = getFolderBaseName(src);
  const next = joinFolderPath(targetParent, baseName);
  if (!next || next === src) return null;
  return next;
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function buildWorkspaceFileTree(
  documents: MarkdownDocument[],
  explicitFolders: string[] = [],
  options: {
    searchQuery?: string;
    activeTag?: string | null;
    includeSubpages?: boolean;
    pinnedDocIds?: readonly string[];
  } = {}
): WorkspaceFileTree {
  const query = (options.searchQuery ?? '').trim().toLowerCase();
  const activeTagLower = (options.activeTag ?? '').trim().toLowerCase();
  const includeSubpages = options.includeSubpages ?? false;
  const pinnedOrder = new Map<string, number>();
  (options.pinnedDocIds ?? []).forEach((id, idx) => {
    if (!pinnedOrder.has(id)) pinnedOrder.set(id, idx);
  });
  const isFiltering = Boolean(query || activeTagLower);

  // 1. Filter documents (hide atomic concept subpages from main explorer by default)
  const visibleDocs = documents.filter((doc) => {
    if (!includeSubpages && isSubpageDocument(doc)) {
      return false;
    }
    if (activeTagLower) {
      const hasTag = (doc.tags ?? []).some(
        (t) => t.toLowerCase() === activeTagLower
      );
      if (!hasTag) return false;
    }
    if (!query) return true;
    const tagMatch = (doc.tags ?? []).some((t) =>
      t.toLowerCase().includes(query)
    );
    return (
      doc.title.toLowerCase().includes(query) ||
      doc.content.toLowerCase().includes(query) ||
      (doc.folder || '').toLowerCase().includes(query) ||
      tagMatch
    );
  });

  // 2. Collect all folders (including synthesized intermediate ancestors)
  const folderPathSet = new Set<string>();
  const filterExpandedSet = new Set<string>();

  if (!isFiltering) {
    for (const raw of explicitFolders) {
      if (!includeSubpages && isSubpageFolder(raw)) continue;
      for (const ancestor of getAncestorFolderPaths(raw)) {
        folderPathSet.add(ancestor);
      }
    }
  } else if (query && !activeTagLower) {
    // Also surface folders whose names match the search query
    for (const raw of explicitFolders) {
      if (!includeSubpages && isSubpageFolder(raw)) continue;
      const norm = normalizeFolderPath(raw);
      if (norm && norm.toLowerCase().includes(query)) {
        for (const ancestor of getAncestorFolderPaths(norm)) {
          folderPathSet.add(ancestor);
          filterExpandedSet.add(folderNodeId(ancestor));
        }
      }
    }
  }

  for (const doc of visibleDocs) {
    const normFolder = normalizeFolderPath(doc.folder);
    if (!normFolder) continue;
    for (const ancestor of getAncestorFolderPaths(normFolder)) {
      folderPathSet.add(ancestor);
      if (isFiltering) {
        filterExpandedSet.add(folderNodeId(ancestor));
      }
    }
  }

  const allFolderPaths = Array.from(folderPathSet).sort((a, b) =>
    naturalCollator.compare(a, b)
  );

  // 3. Build node map & child lists
  const nodes: Record<string, FileTreeNode> = {
    [TREE_ROOT_ID]: {
      id: TREE_ROOT_ID,
      kind: 'root',
      name: 'Workspace',
      children: [],
    },
  };

  const childFoldersByParent = new Map<string, string[]>();
  const childDocsByParent = new Map<string, MarkdownDocument[]>();

  for (const folderPath of allFolderPaths) {
    const parentPath = getFolderParentPath(folderPath);
    const parentId = parentPath ? folderNodeId(parentPath) : TREE_ROOT_ID;
    const id = folderNodeId(folderPath);
    nodes[id] = {
      id,
      kind: 'folder',
      folderPath,
      name: getFolderBaseName(folderPath),
      parentPath,
      children: [],
      docCount: 0,
    };
    const siblings = childFoldersByParent.get(parentId) ?? [];
    siblings.push(id);
    childFoldersByParent.set(parentId, siblings);
  }

  for (const doc of visibleDocs) {
    const normFolder = normalizeFolderPath(doc.folder);
    const parentId = normFolder ? folderNodeId(normFolder) : TREE_ROOT_ID;
    const id = docNodeId(doc.id);
    nodes[id] = {
      id,
      kind: 'doc',
      docId: doc.id,
      name: doc.title.replace(/\.md$/i, ''),
      folderPath: normFolder,
      doc,
    };
    const siblings = childDocsByParent.get(parentId) ?? [];
    siblings.push(doc);
    childDocsByParent.set(parentId, siblings);
  }

  // 4. Sort children VSCode-style: subfolders first (A-Z), then documents (A-Z)
  const assignChildren = (containerId: string) => {
    const folderIds = (childFoldersByParent.get(containerId) ?? []).sort(
      (a, b) => {
        const na = nodes[a];
        const nb = nodes[b];
        return naturalCollator.compare(na?.name ?? a, nb?.name ?? b);
      }
    );
    const docs = (childDocsByParent.get(containerId) ?? []).sort((a, b) => {
      const pinA = pinnedOrder.get(a.id);
      const pinB = pinnedOrder.get(b.id);
      if (pinA !== undefined && pinB !== undefined) return pinA - pinB;
      if (pinA !== undefined) return -1;
      if (pinB !== undefined) return 1;
      return naturalCollator.compare(
        a.title.replace(/\.md$/i, ''),
        b.title.replace(/\.md$/i, '')
      );
    });
    const container = nodes[containerId];
    if (container && (container.kind === 'root' || container.kind === 'folder')) {
      container.children = [...folderIds, ...docs.map((d) => docNodeId(d.id))];
    }
  };

  assignChildren(TREE_ROOT_ID);
  for (const folderPath of allFolderPaths) {
    assignChildren(folderNodeId(folderPath));
  }

  // 5. Compute recursive document count for each folder bottom-up
  const computeCount = (nodeId: string): number => {
    const node = nodes[nodeId];
    if (!node) return 0;
    if (node.kind === 'doc') return 1;
    let total = 0;
    for (const childId of node.children) {
      total += computeCount(childId);
    }
    if (node.kind === 'folder') {
      node.docCount = total;
    }
    return total;
  };
  computeCount(TREE_ROOT_ID);

  return {
    nodes,
    allFolderPaths,
    filterExpandedIds: Array.from(filterExpandedSet),
    totalVisibleDocs: visibleDocs.length,
  };
}
