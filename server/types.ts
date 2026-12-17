export interface CloudDocumentMeta {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  version: number;
  sha256: string;
  size: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  ossKey: string;
}

export interface CloudDocument extends CloudDocumentMeta {
  content: string;
}

export interface DocumentRevision {
  key: string;
  version: number;
  timestamp: number;
  size: number;
  reason?: string;
}

export interface WorkspaceManifest {
  workspaceId: string;
  updatedAt: number;
  folders?: string[];
  docs: Record<string, CloudDocumentMeta>;
}

export interface PendingOssWrite {
  ossKey: string;
  localPath: string;
  contentType: string;
  enqueuedAt: number;
  attempts: number;
  lastError?: string;
}

export interface CreateDocInput {
  id?: string;
  title?: string;
  folder?: string;
  tags?: string[];
  content?: string;
  clientId?: string;
}

export interface UpdateDocInput {
  title?: string;
  folder?: string;
  tags?: string[];
  content: string;
  baseVersion?: number;
  baseContent?: string;
  clientId?: string;
  forceRevision?: boolean;
}

export type UpdateDocResult =
  | {
      status: 'ok';
      doc: CloudDocument;
      changed: boolean;
      autoMerged?: boolean;
      revisionKey?: string;
    }
  | {
      status: 'conflict';
      serverDoc: CloudDocument;
      conflictRevisionKey: string;
    }
  | {
      status: 'not_found';
    };

export interface AssetUploadResult {
  url: string;
  key: string;
  filename: string;
  size: number;
  contentType: string;
  deduplicated: boolean;
}

export type SyncEventName =
  | 'presence'
  | 'doc.created'
  | 'doc.updated'
  | 'doc.deleted'
  | 'doc.restored'
  | 'folders.updated'
  | 'export.updated'
  | 'preferences.updated';

export interface DocViewportState {
  anchor: number;
  head: number;
  scrollTop: number;
  /** Exact 1-based Markdown line number at the top of the viewport (cross-browser & responsive safe) */
  topLine?: number;
  updatedAt: number;
}

export interface WorkbenchStateSnapshot {
  /** Active document ID, or empty string `""` when on Workspace Home */
  activeDocId?: string;
  /** Ordered open tab document IDs */
  openTabIds?: string[];
  /** Pinned tab document IDs */
  pinnedTabIds?: string[];
  /** Expanded sidebar folder node IDs (e.g. `folder:Notes`) */
  expandedFolders?: string[];
  /** Left-rail mode inside the editor */
  leftRailMode?: 'outline' | 'unknowns' | 'concepts';
  /** Whether the Live PPT split sidebar is open */
  livePptOpen?: boolean;
  /** Per-document cursor & scroll position (capped to 60 most recent entries) */
  docViewports?: Record<string, DocViewportState>;
}

export interface UserPreferencesRecord {
  settings: Record<string, string | number | boolean>;
  locale?: 'zh-CN' | 'en' | 'ja';
  customMotto?: string;
  livePptWidth?: number;
  pinnedDocIds?: string[];
  favoriteDocIds?: string[];
  workbench?: WorkbenchStateSnapshot;
  updatedAt: number;
}

export type ApiTokenScope = 'read' | 'write' | 'export';

export interface StoredApiToken {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  tokenHash: string;
  /** AES-256-GCM ciphertext (`enc:v1:...`) allowing the owner to view/copy the token again */
  encryptedSecret?: string;
  scopes: ApiTokenScope[];
  kind: 'api' | 'oauth';
  clientId?: string;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
}

export interface PublicApiToken {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiTokenScope[];
  kind: 'api' | 'oauth';
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
  /** True when the server holds an encrypted copy so the owner can view/copy it repeatedly */
  canReveal: boolean;
}

export type ExportJobStatus = 'queued' | 'processing' | 'completed' | 'failed';
export type ExportArchiveFormat = 'markdown' | 'git';

export interface ExportJob {
  id: string;
  workspaceId: string;
  createdBy: string;
  status: ExportJobStatus;
  format?: ExportArchiveFormat;
  scope: 'all' | 'folder' | 'tag';
  folder?: string;
  tag?: string;
  includeAssets: boolean;
  totalItems: number;
  processedItems: number;
  filename: string;
  sizeBytes: number;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  expiresAt?: number;
}

export type UserRole = 'admin' | 'user';

export interface StoredUser {
  id: string;
  username: string; // lowercase normalized, /^[a-z0-9._-]{3,32}$/
  displayName: string;
  role: UserRole;
  passwordHash: string; // scrypt:<saltHex>:<derivedKeyHex>
  workspaceId: string; // first admin -> 'default', others -> `u_${id}`
  disabled: boolean;
  sessionVersion: number;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number | null;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  workspaceId: string;
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number | null;
}

export interface AuthConfig {
  allowRegistration: boolean; // default true until admin disables it
}

export interface ShareLinkRecord {
  token: string;
  workspaceId: string;
  docId: string;
  ownerUserId: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  passcodeHash: string | null;
  allowDownload: boolean;
  viewCount: number;
  revokedAt: number | null;
}

export interface PublicShareInfo {
  token: string;
  docId: string;
  authorName: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  hasPasscode: boolean;
  allowDownload: boolean;
  viewCount: number;
}

export interface ExcalidrawSceneData {
  type: 'excalidraw';
  version: number;
  source: string;
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

export interface WhiteboardSummary {
  id: string;
  title: string;
  version: number;
  elementCount: number;
  hasThumbnail: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface WhiteboardDetail extends WhiteboardSummary {
  scene: ExcalidrawSceneData;
}
