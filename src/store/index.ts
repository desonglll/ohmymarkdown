export {
  loadAllDocuments,
  saveDocumentToDb,
  deleteDocumentFromDb,
  clearAllDocumentsFromDb,
  saveImageBlob,
  resolveImageUrl,
  revokeCachedImageUrls,
} from './db';

export {
  authApi,
  type AuthUser,
  type AuthStatusResponse,
  type UserRole,
} from './authApi';

export {
  openLocalMarkdownFile,
  saveLocalMarkdownFile,
  openLocalFolder,
  downloadTextFile,
  type LocalFileHandle,
} from './fileSystem';

export {
  cloudSync,
  CloudSyncClient,
  type CloudSyncStatus,
  type SyncState,
  type RemoteRevision,
  type RemoteDocMeta,
  type RemoteDocPayload,
  type CloudHealthInfo,
} from './cloudSync';

export {
  useWorkspaceStore,
  DEFAULT_EDITOR_SETTINGS,
  type WorkspaceState,
  type ImportedDocumentInput,
  type TrashedDocInfo,
} from './useWorkspaceStore';
