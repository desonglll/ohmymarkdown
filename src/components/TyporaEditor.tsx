import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CloudArrowUp, Flag } from '@phosphor-icons/react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { createModernSearchExtension } from '../editor/search/modernSearchPanel';
import type {
  EditorActionId,
  EditorBridge,
  EditorSettings,
  EmacsStatusState,
  MarkdownDocument,
  OutlineItem,
} from '../types';
import {
  createFocusModeExtension,
  createLivePreviewExtension,
  createMarkdownHighlightExtension,
  createMarkdownLanguageSupport,
  createTypewriterExtension,
  scanDocumentStructure,
  selectionHighlightOverlayExtension,
} from '../editor/livePreview';
import { documentStructureField } from '../editor/livePreview/blockWidgets';
import {
  scrollEditorToLine,
  scrollEditorToRange,
} from '../editor/livePreview/scrollNavigation';
import { buildPasteUrlLink } from '../editor/keymaps/smartPaste';
import {
  detectSlashTrigger,
  filterSlashCommands,
  type SlashCommandItem,
} from '../editor/slashCommand/slashCommands';
import { SlashCommandMenu } from './SlashCommandMenu';
import {
  PASTE_URL_MODES,
  PasteUrlPopover,
  type PasteUrlAnchorRect,
} from './PasteUrlPopover';
import {
  isEligibleForPasteUrlMenu,
  serializeLinkLine,
  type LinkDisplayMode,
} from '../features/linkCard/linkCardModel';
import type { LightboxImagePayload } from './ImageLightbox';
import {
  buildWhiteboardMarkdown,
  spliceBlockAtCursor,
} from '../features/whiteboard/whiteboardEmbed';
import { StandByClockWidget } from '../features/clock/StandByClockWidget';
import { getParagraphCollapsedLeadingSpaceLength } from '../editor/livePreview/inlinePreview';
import {
  PPTX_FULLSCREEN_EVENT,
  type PptxFullscreenEventDetail,
} from '../features/pptx/InlinePptxWidget';
import {
  PDF_FULLSCREEN_EVENT,
  type PdfFullscreenEventDetail,
} from '../features/pdf/InlinePdfWidget';
import {
  buildPdfAttachmentLine,
  isPdfFileName,
} from '../features/pdf/pdfEmbed';
import { OFFICE_EDIT_EVENT } from '../features/office/InlineOfficeWidget';
import type {
  OfficeEditRequest,
  OfficeSavedPayload,
} from '../features/office/OfficeStudioModal';
import {
  buildOfficeAttachmentLine,
  getOfficeMeta,
  isOfficeFileName,
  locateOfficeAttachmentLine,
  type OfficeKind,
} from '../features/office/officeEmbed';
import {
  createBlankOfficeDocument,
  putCachedOfficeBuffer,
  saveOfficeBytesToOss,
} from '../features/office/officeStorage';

const ImageLightbox = lazy(() =>
  import('./ImageLightbox').then((m) => ({ default: m.ImageLightbox }))
);
const PptxFullscreenModal = lazy(() =>
  import('../features/pptx/PptxFullscreenModal').then((m) => ({
    default: m.PptxFullscreenModal,
  }))
);
const PdfFullscreenModal = lazy(() =>
  import('../features/pdf/PdfFullscreenModal').then((m) => ({
    default: m.PdfFullscreenModal,
  }))
);
const OfficeStudioModal = lazy(() =>
  import('../features/office/OfficeStudioModal').then((m) => ({
    default: m.OfficeStudioModal,
  }))
);
import { computeMinimalTextChanges } from '../editor/format';
import { createSmartWordSelectionExtension } from '../editor/wordSegmentation';
import {
  getSlideBreakLineStatus,
  insertSlideBreakAfterLine,
  removeSlideBreakAtLine,
} from '../editor/slides/slideBreakCommands';
import {
  createNoteDecorationsExtension,
  setActiveNoteIdEffect,
} from '../editor/notes/noteDecorations';
import {
  findNoteAnchorInDoc,
  findNotesCommentRange,
  type DocumentNote,
  type NoteKind,
} from '../editor/notes/noteStore';
import { MarginNotesLayer } from './MarginNotesLayer';
import {
  DocumentOutlineRail,
  type LeftRailMode,
  type UnknownBookmarkItem,
} from './DocumentOutlineRail';
import {
  SelectionBubbleToolbar,
  type SelectionRectBox,
} from './SelectionBubbleToolbar';
import {
  OrderedListMarkerPopover,
  type OrderedListMarkerPopoverState,
} from './OrderedListMarkerPopover';
import { WikiLinkPopover } from './WikiLinkPopover';
import { AiSteeringFloatingBar } from './AiSteeringFloatingBar';
import {
  INITIAL_AI_GHOST_STATE,
  acceptActiveAiCandidate,
  aiGhostStateField,
  clearAiGhostEffect,
  createAiInlineCompletionExtension,
  resolveTabIntent,
  selectAiCandidateEffect,
  setAiGhostStateEffect,
  type AiGhostState,
} from '../editor/ai/inlineCompletion';
import { aiApi, type AiUserStatus } from '../store/aiApi';
import {
  isByokDirectReady,
  loadByokDirectConfig,
  streamClientDirectCompletion,
  type ByokDirectConfig,
} from '../editor/ai/clientDirectAi';
import { resolveSubpageByTarget } from '../editor/subpages/subpageModel';
import {
  createEmacsExtension,
  createTyporaKeymapExtension,
  emacsMinibufferController,
  executeEditorAction,
  getOrderedListRunInfo,
  insertMarkdownTable,
  setOrderedListStartNumber,
  type OrderedListRunInfo,
} from '../editor/keymaps';
import { resolveImageUrl } from '../store';
import { useI18n } from '../i18n';
import {
  formatFileSize,
  isOssMediaUrl,
  resolveDirectOssUrl,
  type DirectUploadResult,
} from '../utils/mediaUpload';

const DROP_OVERLAY_COPY = {
  'zh-CN': {
    title: '松开上传图片或文件直传 OSS',
    subtitle: '图片自动压缩至 ≤ 200KB · .md 文件将导入为新文档',
  },
  en: {
    title: 'Drop images or files to upload',
    subtitle: 'Images auto-compressed to ≤ 200KB · .md files import as new documents',
  },
  ja: {
    title: 'ドロップして画像・ファイルをアップロード',
    subtitle: '画像は自動で 200KB 以下に圧縮 · .md ファイルは新規ドキュメントとして取り込み',
  },
} as const;

export interface TyporaEditorProps {
  docId: string;
  docTitle?: string;
  onRenameTitle?: (nextTitle: string) => void;
  content: string;
  remoteUpdateSeq: number;
  /** Cloud-synced per-document cursor & scroll viewports */
  docViewports?: Record<string, SavedCursorViewport>;
  /** Incremented when cloud workbench viewports hydrate so editor restores exact scroll & cursor */
  viewportHydratedSeq?: number;
  onViewportChange?: (docId: string, viewport: SavedCursorViewport) => void;
  settings: EditorSettings;
  onChange: (content: string) => void;
  onActiveLineChange: (line: number) => void;
  onEmacsStatusChange: (status: EmacsStatusState) => void;
  onAction: (action: EditorActionId) => void;
  onOpenCommandPalette: () => void;
  onOpenGlobalSearch?: (initialQuery?: string) => void;
  onOpenShortcuts: () => void;
  onSwitchBuffer: () => void;
  onUploadImage?: (file: File | Blob, filename?: string) => Promise<string | DirectUploadResult>;
  onCreateWhiteboard?: () => Promise<{ id: string; title: string } | null>;
  onOpenWhiteboard?: (boardId: string, title?: string) => void;
  onDropMarkdownFiles?: (files: Array<{ title: string; content: string }>) => void;
  activeNoteId?: string | null;
  notes?: DocumentNote[];
  showMarginNotes?: boolean;
  outline?: OutlineItem[];
  unknownItems?: UnknownBookmarkItem[];
  leftRailMode?: LeftRailMode;
  activeLine?: number;
  outlineOpen?: boolean;
  onToggleOutline?: () => void;
  onJumpToHeading?: (item: OutlineItem) => void;
  onJumpToUnknown?: (item: UnknownBookmarkItem) => void;
  onOpenUnknownConcept?: (item: UnknownBookmarkItem) => void;
  onToggleUnknownResolved?: (id: string, resolved: boolean) => void;
  onDeleteUnknown?: (id: string) => void;
  isMobile?: boolean;
  isKeyboardOpen?: boolean;
  livePptOpen?: boolean;
  zenMode?: boolean;
  contextMenuOpen?: boolean;
  isSubpageEditor?: boolean;
  allDocuments?: MarkdownDocument[];
  existingWikiTargets?: ReadonlySet<string>;
  onOpenWikiLink?: (target: string) => void;
  onOpenWikiLinkInTab?: (target: string) => void;
  onOpenWikiLinkFull?: (docId: string) => void;
  onCreateSubpage?: (from: number, to: number, text: string) => void;
  onAddNote?: (from: number, to: number) => void;
  onAddUnknown?: (from: number, to: number) => void;
  onClickNote?: (noteId: string, kind: NoteKind) => void;
  onSelectNote?: (noteId: string, jumpToEditor?: boolean) => void;
  onUpdateNote?: (
    noteId: string,
    patch: Partial<Pick<DocumentNote, 'comment' | 'color' | 'resolved'>>
  ) => void;
  onDeleteNote?: (noteId: string) => void;
  onClearActiveNote?: () => void;
  onMarginModeChange?: (inlineActive: boolean) => void;
  onEditorContextMenu?: (
    event: React.MouseEvent,
    selection: {
      from: number;
      to: number;
      text: string;
      orderedListInfo?: OrderedListRunInfo | null;
    }
  ) => void;
}

interface SavedCursorViewport {
  anchor: number;
  head: number;
  scrollTop: number;
  topLine?: number;
  updatedAt: number;
}

const CURSOR_STORAGE_KEY = 'typomark-cursor-positions';
const MAX_SAVED_CURSORS = 100;

function loadAllSavedCursors(): Record<string, SavedCursorViewport> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CURSOR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedCursorViewport>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function loadSavedCursor(docId: string): SavedCursorViewport | null {
  if (!docId) return null;
  const entry = loadAllSavedCursors()[docId];
  if (
    !entry ||
    typeof entry.anchor !== 'number' ||
    typeof entry.head !== 'number' ||
    typeof entry.scrollTop !== 'number'
  ) {
    return null;
  }
  return entry;
}

function saveCursorToStorage(docId: string, pos: SavedCursorViewport): void {
  if (!docId || typeof window === 'undefined') return;
  try {
    const all = loadAllSavedCursors();
    all[docId] = pos;
    const keys = Object.keys(all);
    if (keys.length > MAX_SAVED_CURSORS) {
      keys
        .sort((a, b) => (all[a]?.updatedAt ?? 0) - (all[b]?.updatedAt ?? 0))
        .slice(0, keys.length - MAX_SAVED_CURSORS)
        .forEach((k) => {
          delete all[k];
        });
    }
    window.localStorage.setItem(CURSOR_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota / privacy storage errors
  }
}

function computeBodyStartOffset(docText: string): number {
  let bodyStart = 0;
  const structure = scanDocumentStructure(docText);
  if (structure.frontmatter) {
    bodyStart = structure.frontmatter.to;
    while (bodyStart < docText.length && docText[bodyStart] === '\n') {
      bodyStart += 1;
    }
  }
  return Math.min(bodyStart, docText.length);
}

function shouldAutoFocusEditor(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  // Avoid popping virtual keyboard unexpectedly on touch-primary phones/tablets
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 768) {
    return false;
  }
  // Never steal focus if user is actively typing in a modal/search/rename input
  const active = document.activeElement as HTMLElement | null;
  if (
    active &&
    active !== document.body &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT')
  ) {
    return false;
  }
  return true;
}

export const TyporaEditor = React.forwardRef<EditorBridge, TyporaEditorProps>(
  function TyporaEditor(
    {
      docId,
      docTitle = '',
      onRenameTitle,
      content,
      remoteUpdateSeq,
      docViewports,
      viewportHydratedSeq = 0,
      onViewportChange,
      settings,
      onChange,
      onActiveLineChange,
      onEmacsStatusChange,
      onAction,
      onOpenCommandPalette,
      onOpenGlobalSearch,
      onOpenShortcuts,
      onSwitchBuffer,
      onUploadImage,
      onCreateWhiteboard,
      onOpenWhiteboard,
      onDropMarkdownFiles,
      activeNoteId = null,
      notes = [],
      showMarginNotes = true,
      outline = [],
      unknownItems = [],
      leftRailMode = 'outline',
      activeLine = 1,
      outlineOpen = false,
      onToggleOutline,
      onJumpToHeading,
      onJumpToUnknown,
      onOpenUnknownConcept,
      onToggleUnknownResolved,
      onDeleteUnknown,
      isMobile = false,
      isKeyboardOpen = false,
      livePptOpen = false,
      zenMode = false,
      contextMenuOpen = false,
      isSubpageEditor = false,
      allDocuments = [],
      existingWikiTargets,
      onOpenWikiLink,
      onOpenWikiLinkInTab,
      onOpenWikiLinkFull,
      onCreateSubpage,
      onAddNote,
      onAddUnknown,
      onClickNote,
      onSelectNote,
      onUpdateNote,
      onDeleteNote,
      onClearActiveNote,
      onMarginModeChange,
      onEditorContextMenu,
    },
    ref
  ) {
    const { locale } = useI18n();
    const dropOverlayCopy = DROP_OVERLAY_COPY[locale] ?? DROP_OVERLAY_COPY.en;
    const outerHostRef = useRef<HTMLDivElement>(null);
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const marginTrackRef = useRef<HTMLDivElement | null>(null);
    const readingProgressBarRef = useRef<HTMLDivElement | null>(null);
    const currentDocIdRef = useRef<string>(docId);
    const lastEmittedContentRef = useRef<string>(content);
    const [isDraggingFiles, setIsDraggingFiles] = useState(false);
    const dragDepthRef = useRef(0);

    // AI Inline Completion & Option+Enter Multi-Candidate Steering state
    const [aiStatus, setAiStatus] = useState<AiUserStatus | null>(null);
    const [aiGhostUi, setAiGhostUi] = useState<AiGhostState>(INITIAL_AI_GHOST_STATE);
    const [aiTabYieldsToIndent, setAiTabYieldsToIndent] = useState(false);
    const [aiAnchorCoords, setAiAnchorCoords] = useState<{
      top: number;
      bottom: number;
      left: number;
    } | null>(null);
    const aiAbortRef = useRef<AbortController | null>(null);
    const aiDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const aiPendingAfterComposeRef = useRef<boolean>(false);
    const aiStatusRef = useRef<AiUserStatus | null>(null);
    const aiByokRef = useRef<ByokDirectConfig>(loadByokDirectConfig());
    const allDocumentsRef = useRef<MarkdownDocument[]>(allDocuments);
    allDocumentsRef.current = allDocuments;
    const aiMetaRef = useRef({
      docId,
      docTitle: docTitle ?? '',
      folder: '',
      tags: [] as string[],
      aiEnabled: settings.aiEnabled,
      aiTriggerMode: settings.aiTriggerMode,
      aiDebounceMs: settings.aiDebounceMs,
      aiCandidateCount: settings.aiCandidateCount,
      aiUseKnowledgeBase: settings.aiUseKnowledgeBase,
      sourceMode: settings.sourceMode,
    });
    const currentMetaDoc = allDocuments.find((d) => d.id === docId);
    aiMetaRef.current = {
      docId,
      docTitle: docTitle ?? currentMetaDoc?.title ?? '',
      folder: currentMetaDoc?.folder ?? '',
      tags: currentMetaDoc?.tags ?? [],
      aiEnabled: settings.aiEnabled,
      aiTriggerMode: settings.aiTriggerMode,
      aiDebounceMs: settings.aiDebounceMs,
      aiCandidateCount: settings.aiCandidateCount,
      aiUseKnowledgeBase: settings.aiUseKnowledgeBase,
      sourceMode: settings.sourceMode,
    };
    aiStatusRef.current = aiStatus;

    // Fetch backend AI availability & refresh local BYOK direct config on mount / update
    useEffect(() => {
      let cancelled = false;
      const refreshAiStatus = () => {
        aiByokRef.current = loadByokDirectConfig();
        void aiApi
          .getStatus()
          .then((res) => {
            if (!cancelled) setAiStatus(res.status);
          })
          .catch(() => {
            // Silently treat server AI as unavailable if offline or unauthenticated
          });
      };
      refreshAiStatus();
      window.addEventListener('ohmymarkdown:ai-config-updated', refreshAiStatus);
      return () => {
        cancelled = true;
        window.removeEventListener('ohmymarkdown:ai-config-updated', refreshAiStatus);
      };
    }, []);

    const cancelAiInFlight = useCallback(() => {
      if (aiDebounceTimerRef.current !== null) {
        clearTimeout(aiDebounceTimerRef.current);
        aiDebounceTimerRef.current = null;
      }
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
      }
    }, []);

    const measureAiAnchorCoords = useCallback(
      (targetView: EditorView, anchorPos: number) => {
        const safePos = Math.max(0, Math.min(anchorPos, targetView.state.doc.length));
        const cursorCoords = targetView.coordsAtPos(safePos);
        const ghostEl = targetView.dom.querySelector('.cm-ai-ghost-text') as HTMLElement | null;
        const ghostRect = ghostEl ? ghostEl.getBoundingClientRect() : null;

        if (cursorCoords && ghostRect && ghostRect.height > 0) {
          setAiAnchorCoords({
            top: Math.min(cursorCoords.top, ghostRect.top),
            bottom: Math.max(cursorCoords.bottom, ghostRect.bottom),
            left: Math.min(cursorCoords.left, ghostRect.left),
          });
          return;
        }
        if (ghostRect && ghostRect.height > 0) {
          setAiAnchorCoords({
            top: ghostRect.top,
            bottom: ghostRect.bottom,
            left: ghostRect.left,
          });
          return;
        }
        if (cursorCoords) {
          setAiAnchorCoords({
            top: cursorCoords.top,
            bottom: cursorCoords.bottom,
            left: cursorCoords.left,
          });
        }
      },
      []
    );

    const dismissAiGhost = useCallback(
      (targetView?: EditorView | null) => {
        cancelAiInFlight();
        const v = targetView ?? viewRef.current;
        if (v) {
          v.dispatch({ effects: clearAiGhostEffect.of(undefined) });
        }
        setAiGhostUi(INITIAL_AI_GHOST_STATE);
        setAiAnchorCoords(null);
      },
      [cancelAiInFlight]
    );

    const requestAiCompletion = useCallback(
      (
        targetView: EditorView,
        opts: {
          anchorPos: number;
          instruction?: string;
          steeringOpen?: boolean;
          previousCandidate?: string;
          instructionHistory?: string[];
        }
      ) => {
        cancelAiInFlight();
        const meta = aiMetaRef.current;
        const pos = Math.max(0, Math.min(opts.anchorPos, targetView.state.doc.length));
        const fullDoc = targetView.state.doc.toString();
        const prefix = fullDoc.slice(Math.max(0, pos - 3600), pos);
        const suffix = fullDoc.slice(pos, Math.min(fullDoc.length, pos + 1200));

        const coords = targetView.coordsAtPos(pos);
        if (coords) {
          setAiAnchorCoords({
            top: coords.top,
            bottom: coords.bottom,
            left: coords.left,
          });
        }

        const nextHistory = opts.instruction?.trim()
          ? [...(opts.instructionHistory ?? []), opts.instruction.trim()].slice(-6)
          : (opts.instructionHistory ?? []);

        targetView.dispatch({
          effects: setAiGhostStateEffect.of({
            phase: 'loading',
            anchorPos: pos,
            steeringOpen: Boolean(opts.steeringOpen),
            instructionHistory: nextHistory,
            errorMessage: null,
          }),
        });

        const controller = new AbortController();
        aiAbortRef.current = controller;
        const requestedDocLen = targetView.state.doc.length;

        const completionReq = {
          docId: meta.docId,
          docTitle: meta.docTitle,
          folder: meta.folder,
          tags: meta.tags,
          prefix,
          suffix,
          candidateCount: meta.aiCandidateCount,
          instruction: opts.instruction,
          previousCandidate: opts.previousCandidate,
          instructionHistory: opts.instructionHistory,
          useKnowledgeBase: meta.aiUseKnowledgeBase,
        };
        const streamCallbacks = {
          onMeta: ({ sources, modelLabel }: { sources: AiGhostState['sources']; modelLabel: string }) => {
            if (controller.signal.aborted || viewRef.current !== targetView) return;
            targetView.dispatch({
              effects: setAiGhostStateEffect.of({
                sources,
                modelLabel,
              }),
            });
          },
          onCandidates: ({ candidates }: { candidates: AiGhostState['candidates'] }) => {
            if (controller.signal.aborted || viewRef.current !== targetView) return;
            if (targetView.state.doc.length !== requestedDocLen) return;
            targetView.dispatch({
              effects: setAiGhostStateEffect.of({
                phase: 'streaming',
                anchorPos: pos,
                candidates,
              }),
            });
          },
          onDone: ({
            candidates,
            sources,
            modelLabel,
          }: {
            candidates: AiGhostState['candidates'];
            sources: AiGhostState['sources'];
            modelLabel: string;
          }) => {
            if (controller.signal.aborted || viewRef.current !== targetView) return;
            if (aiAbortRef.current === controller) {
              aiAbortRef.current = null;
            }
            if (targetView.state.doc.length !== requestedDocLen) return;
            if (candidates.length === 0) {
              if (opts.steeringOpen) {
                targetView.dispatch({
                  effects: setAiGhostStateEffect.of({
                    phase: 'error',
                    errorMessage: '模型未返回可用续写内容，请换个提示方向重试',
                  }),
                });
              } else {
                targetView.dispatch({ effects: clearAiGhostEffect.of(undefined) });
              }
              return;
            }
            targetView.dispatch({
              effects: setAiGhostStateEffect.of({
                phase: 'ready',
                anchorPos: pos,
                candidates,
                activeIndex: 0,
                sources,
                modelLabel,
                errorMessage: null,
              }),
            });
          },
          onError: (message: string) => {
            if (controller.signal.aborted || viewRef.current !== targetView) return;
            if (aiAbortRef.current === controller) {
              aiAbortRef.current = null;
            }
            targetView.dispatch({
              effects: setAiGhostStateEffect.of({
                phase: 'error',
                anchorPos: pos,
                errorMessage: message,
                steeringOpen: Boolean(opts.steeringOpen),
              }),
            });
            // Auto-clear transient non-steering errors after 5s so editor stays calm
            if (!opts.steeringOpen && !opts.instruction) {
              window.setTimeout(() => {
                if (viewRef.current !== targetView) return;
                const cur = targetView.state.field(aiGhostStateField, false);
                if (cur && cur.phase === 'error' && !cur.steeringOpen) {
                  targetView.dispatch({ effects: clearAiGhostEffect.of(undefined) });
                }
              }, 5000);
            }
          },
        };

        const byokCfg = aiByokRef.current;
        const streamPromise = isByokDirectReady(byokCfg)
          ? streamClientDirectCompletion(
              byokCfg,
              completionReq,
              allDocumentsRef.current,
              streamCallbacks,
              controller.signal
            )
          : aiApi.streamInlineCompletion(completionReq, streamCallbacks, controller.signal);

        void streamPromise.catch(() => {
          if (aiAbortRef.current === controller) {
            aiAbortRef.current = null;
          }
        });
      },
      [cancelAiInFlight]
    );

    const scheduleAiAutoTrigger = useCallback(
      (targetView: EditorView, delayOverrideMs?: number) => {
        const meta = aiMetaRef.current;
        const aiAvailable =
          isByokDirectReady(aiByokRef.current) || Boolean(aiStatusRef.current?.available);
        const curAi = targetView.state.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
        const sel = targetView.state.selection.main;
        if (
          targetView.composing ||
          !sel.empty ||
          !meta.aiEnabled ||
          meta.aiTriggerMode !== 'auto' ||
          !aiAvailable ||
          slashStateRef.current ||
          curAi.phase !== 'idle' ||
          curAi.steeringOpen
        ) {
          return;
        }
        const structure = targetView.state.field(documentStructureField, false);
        const inFrontmatter =
          Boolean(structure?.structure?.frontmatter) &&
          sel.head <= (structure?.structure?.frontmatter?.to ?? 0);
        const docLen = targetView.state.doc.length;
        const suffixHead = targetView.state.doc.sliceString(
          sel.head,
          Math.min(docLen, sel.head + 2)
        );
        const atCleanBoundary =
          suffixHead === '' || /^[\s\n\r.,;:!?，。；：！？)\]}》」”']/.test(suffixHead);
        const prefixSample = targetView.state.doc.sliceString(
          Math.max(0, sel.head - 240),
          sel.head
        );
        if (inFrontmatter || !atCleanBoundary || prefixSample.trim().length < 2) {
          return;
        }
        if (aiDebounceTimerRef.current !== null) {
          clearTimeout(aiDebounceTimerRef.current);
        }
        const targetPos = sel.head;
        const delayMs = delayOverrideMs ?? meta.aiDebounceMs;
        aiDebounceTimerRef.current = setTimeout(() => {
          aiDebounceTimerRef.current = null;
          if (viewRef.current !== targetView || targetView.composing) return;
          const curSel = targetView.state.selection.main;
          if (!curSel.empty || curSel.head !== targetPos) return;
          requestAiCompletion(targetView, { anchorPos: targetPos });
        }, delayMs);
      },
      [requestAiCompletion]
    );

    const openAiSteeringAtCursor = useCallback(
      (targetView?: EditorView | null) => {
        const v = targetView ?? viewRef.current;
        if (!v) return;
        const curState = v.state.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
        const pos =
          curState.candidates.length > 0 ? curState.anchorPos : v.state.selection.main.head;
        const coords = v.coordsAtPos(pos);
        if (coords) {
          setAiAnchorCoords({
            top: coords.top,
            bottom: coords.bottom,
            left: coords.left,
          });
        }
        const aiAvailable =
          isByokDirectReady(aiByokRef.current) || Boolean(aiStatusRef.current?.available);
        v.dispatch({
          effects: setAiGhostStateEffect.of({
            anchorPos: pos,
            steeringOpen: true,
            errorMessage:
              !aiAvailable
                ? '尚未配置可用 AI 模型：管理员可在「账户 → AI 模型」配置，或个人在「偏好设置 → AI 写作」开启浏览器直连（BYOK）'
                : null,
            phase: !aiAvailable ? 'error' : curState.phase,
          }),
        });
      },
      []
    );

    // Clear AI ghost & cancel stream on document switch or unmount
    useEffect(() => {
      dismissAiGhost();
      return () => {
        cancelAiInFlight();
      };
    }, [docId, dismissAiGhost, cancelAiInFlight]);

    // Feishu-style floating selection bubble state (Desktop + 100% Touch/Mobile)
    const [selectionBubble, setSelectionBubble] = useState<{
      from: number;
      to: number;
      text: string;
      rect: SelectionRectBox;
    } | null>(null);
    const [isTouchPointer, setIsTouchPointer] = useState(isMobile);
    const [olMarkerPopover, setOlMarkerPopover] =
      useState<OrderedListMarkerPopoverState | null>(null);
    const [hoverSlideBreak, setHoverSlideBreak] = useState<{
      lineNumber: number;
      top: number;
      left: number;
      right: number;
      isExistingBreak: boolean;
    } | null>(null);
    const [flagHovered, setFlagHovered] = useState(false);
    const [scrollSpyLine, setScrollSpyLine] = useState<number | null>(null);
    const [lightboxImage, setLightboxImage] = useState<LightboxImagePayload | null>(null);
    const [fullscreenPptx, setFullscreenPptx] = useState<PptxFullscreenEventDetail | null>(null);
    const [fullscreenPdf, setFullscreenPdf] = useState<PdfFullscreenEventDetail | null>(null);
    const [officeEditRequest, setOfficeEditRequest] = useState<OfficeEditRequest | null>(null);
    const [wikiHover, setWikiHover] = useState<{
      anchorEl: HTMLElement;
      target: string;
    } | null>(null);
    const wikiHoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const wikiHoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const slashUploadInputRef = useRef<HTMLInputElement>(null);
    const slashPptxInputRef = useRef<HTMLInputElement>(null);
    const slashWordInputRef = useRef<HTMLInputElement>(null);
    const slashExcelInputRef = useRef<HTMLInputElement>(null);
    const slashPdfInputRef = useRef<HTMLInputElement>(null);
    const [slashState, setSlashState] = useState<{
      from: number;
      to: number;
      query: string;
      rect: SelectionRectBox;
    } | null>(null);
    const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
    const slashItems = useMemo(
      () => (slashState ? filterSlashCommands(slashState.query) : []),
      [slashState?.query]
    );
    const slashStateRef = useRef(slashState);
    slashStateRef.current = slashState;
    const slashItemsRef = useRef(slashItems);
    slashItemsRef.current = slashItems;
    const slashIdxRef = useRef(slashSelectedIdx);
    slashIdxRef.current = slashSelectedIdx;

    // Notion-style Paste URL Popover state (URL / Bookmark Card / Embedded Page)
    const [pasteUrlState, setPasteUrlState] = useState<{
      url: string;
      from: number;
      to: number;
      rect: PasteUrlAnchorRect;
    } | null>(null);
    const [pasteUrlSelectedIdx, setPasteUrlSelectedIdx] = useState(0);
    const pasteUrlKeyboardNavRef = useRef(false);
    const pasteUrlStateRef = useRef(pasteUrlState);
    pasteUrlStateRef.current = pasteUrlState;
    const pasteUrlIdxRef = useRef(pasteUrlSelectedIdx);
    pasteUrlIdxRef.current = pasteUrlSelectedIdx;

    const applyPasteUrlMode = useCallback(
      (mode: LinkDisplayMode, resolvedTitle?: string) => {
        const active = pasteUrlStateRef.current;
        const view = viewRef.current;
        setPasteUrlState(null);
        pasteUrlKeyboardNavRef.current = false;
        if (!active || !view || mode === 'url') return;

        const docLen = view.state.doc.length;
        const safeFrom = Math.max(0, Math.min(active.from, docLen));
        const safeTo = Math.max(safeFrom, Math.min(active.to, docLen));
        const line = view.state.doc.lineAt(safeFrom);
        const currentSlice = view.state.sliceDoc(safeFrom, safeTo).trim();
        if (currentSlice !== active.url && !line.text.includes(active.url)) {
          return;
        }

        const replacement = serializeLinkLine(mode, active.url, resolvedTitle);
        const isLastLine = line.number === view.state.doc.lines;
        const insertText = isLastLine ? `${replacement}\n` : replacement;
        const nextCursor = isLastLine
          ? line.from + insertText.length
          : Math.min(view.state.doc.length - (line.to - line.from) + insertText.length, line.from + insertText.length);

        view.dispatch({
          changes: { from: line.from, to: line.to, insert: insertText },
          selection: { anchor: nextCursor },
          scrollIntoView: true,
        });
        try {
          view.contentDOM.focus({ preventScroll: true });
        } catch {
          view.focus();
        }
      },
      []
    );
    const applyPasteUrlModeRef = useRef(applyPasteUrlMode);
    applyPasteUrlModeRef.current = applyPasteUrlMode;
    const isSelectingPointerRef = useRef(false);
    const lastPointerTouchRef = useRef(isMobile);
    const pointerPressMetaRef = useRef<{
      isMultiClick: boolean;
      downX: number;
      downY: number;
      movedDuringPress: boolean;
    }>({ isMultiClick: false, downX: 0, downY: 0, movedDuringPress: false });
    const awaitingMultiClickMouseMoveRef = useRef<{ x: number; y: number } | null>(null);
    const selectionBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const selectionBubbleVisibleRef = useRef(false);
    selectionBubbleVisibleRef.current = selectionBubble !== null;

    // Cross-browser viewport restore guards (prevent initial boot / unmeasured height clamping
    // from clobbering cloud scroll positions with 0, and re-converge after CDN fonts/widgets load)
    const isRestoringViewportRef = useRef(false);
    const userInteractedDocRef = useRef(false);
    const restoreTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
    const pendingRestoreRef = useRef<{ docId: string; saved: SavedCursorViewport } | null>(null);

    const resolveBestSavedViewport = useCallback((targetDocId: string): SavedCursorViewport | null => {
      if (!targetDocId) return null;
      const fromLocal = loadSavedCursor(targetDocId);
      const fromCloud = callbacksRef.current.docViewports?.[targetDocId] ?? null;
      if (fromCloud && fromLocal) {
        return (fromCloud.updatedAt ?? 0) >= (fromLocal.updatedAt ?? 0) ? fromCloud : fromLocal;
      }
      return fromCloud ?? fromLocal;
    }, []);

    const cancelViewportRestore = useCallback(() => {
      isRestoringViewportRef.current = false;
      pendingRestoreRef.current = null;
      for (const t of restoreTimersRef.current) clearTimeout(t);
      restoreTimersRef.current = [];
    }, []);

    const computeViewportSnapshot = useCallback((targetView: EditorView): SavedCursorViewport => {
      const sel = targetView.state.selection.main;
      const scrollTop = Math.max(0, Math.round(targetView.scrollDOM.scrollTop));
      let topLine = 1;
      try {
        const topBlock = targetView.lineBlockAtHeight(scrollTop + 24);
        topLine = targetView.state.doc.lineAt(topBlock.from).number;
      } catch {
        topLine = 1;
      }
      return {
        anchor: sel.anchor,
        head: sel.head,
        scrollTop,
        topLine,
        updatedAt: Date.now(),
      };
    }, []);

    const applyViewportScrollOnce = useCallback(
      (targetView: EditorView, saved: SavedCursorViewport) => {
        if (viewRef.current !== targetView) return;
        const lines = targetView.state.doc.lines;
        if (typeof saved.topLine === 'number' && saved.topLine > 1 && saved.topLine <= lines) {
          const lineFrom = targetView.state.doc.line(saved.topLine).from;
          targetView.dispatch({
            effects: EditorView.scrollIntoView(lineFrom, { y: 'start', yMargin: 24 }),
          });
          // Fine-tune pixel scrollTop only if scrollHeight can accommodate it and line is close
          if (saved.scrollTop > 0) {
            const maxScroll = Math.max(
              0,
              targetView.scrollDOM.scrollHeight - targetView.scrollDOM.clientHeight
            );
            if (maxScroll >= saved.scrollTop && Math.abs(targetView.scrollDOM.scrollTop - saved.scrollTop) < 160) {
              targetView.scrollDOM.scrollTop = saved.scrollTop;
            }
          }
        } else if (saved.scrollTop > 0) {
          targetView.scrollDOM.scrollTop = saved.scrollTop;
          targetView.requestMeasure();
        } else if (saved.head > 0) {
          const clampedHead = Math.max(0, Math.min(saved.head, targetView.state.doc.length));
          if (clampedHead > 0) {
            targetView.dispatch({
              effects: EditorView.scrollIntoView(clampedHead, { y: 'center' }),
            });
          }
        }
      },
      []
    );

    const startViewportRestore = useCallback(
      (
        targetView: EditorView,
        targetDocId: string,
        saved: SavedCursorViewport,
        autoFocus = false
      ) => {
        cancelViewportRestore();
        isRestoringViewportRef.current = true;
        pendingRestoreRef.current = { docId: targetDocId, saved };

        const runIfActive = () => {
          if (
            !isRestoringViewportRef.current ||
            viewRef.current !== targetView ||
            currentDocIdRef.current !== targetDocId
          ) {
            return;
          }
          applyViewportScrollOnce(targetView, saved);
        };

        requestAnimationFrame(() => {
          runIfActive();
          requestAnimationFrame(() => {
            runIfActive();
            if (autoFocus && viewRef.current === targetView && shouldAutoFocusEditor()) {
              targetView.contentDOM.focus({ preventScroll: true });
            }
          });
        });

        // Re-converge after CDN fonts, KaTeX blocks, Mermaid diagrams, and images settle
        for (const delayMs of [140, 380]) {
          restoreTimersRef.current.push(setTimeout(runIfActive, delayMs));
        }
        restoreTimersRef.current.push(
          setTimeout(() => {
            isRestoringViewportRef.current = false;
            pendingRestoreRef.current = null;
          }, 680)
        );
      },
      [applyViewportScrollOnce, cancelViewportRestore]
    );

    // Feishu-style inline right-margin notes geometry state
    const [hostWidth, setHostWidth] = useState<number>(() =>
      typeof window !== 'undefined' ? window.innerWidth : 1280
    );
    const [marginLayout, setMarginLayout] = useState<{
      anchorYMap: Record<string, number>;
      anchorFromMap: Record<string, number>;
      railLeft: number;
      railWidth: number;
    }>({
      anchorYMap: {},
      anchorFromMap: {},
      railLeft: 0,
      railWidth: 244,
    });

    const canShowInlineMargin = !zenMode && hostWidth >= 860;
    const hasInlineMarginNotes =
      canShowInlineMargin && showMarginNotes && notes.length > 0;
    const canDockInlineOutline = !zenMode && (hasInlineMarginNotes
      ? hostWidth >= 1060
      : hostWidth >= 900);
    const hasInlineLeftOutline = !zenMode && outlineOpen && canDockInlineOutline;
    const [clockReserveHeight, setClockReserveHeight] = useState(132);
    const showBottomLeftClock =
      !zenMode &&
      !isMobile &&
      !isSubpageEditor &&
      (hasInlineLeftOutline || hostWidth >= settings.maxEditorWidth + 440);

    // Latest callback refs so CM6 compartments/listeners never go stale
    const callbacksRef = useRef({
      onChange,
      onActiveLineChange,
      onEmacsStatusChange,
      onAction,
      onOpenCommandPalette,
      onOpenGlobalSearch,
      onOpenShortcuts,
      onSwitchBuffer,
      onUploadImage,
      onCreateWhiteboard,
      onOpenWhiteboard,
      onDropMarkdownFiles,
      onClickNote,
      onClearActiveNote,
      onMarginModeChange,
      docViewports,
      onViewportChange,
      notes,
      activeNoteId,
      sourceMode: settings.sourceMode,
      theme: settings.theme,
      showLineNumbersInCode: settings.showLineNumbersInCode,
      paragraphFirstLineIndent: settings.paragraphFirstLineIndent,
      docTitle,
      onRenameTitle,
      existingWikiTargets,
      onOpenWikiLink,
      onOpenWikiLinkInTab,
    });
    callbacksRef.current = {
      onChange,
      onActiveLineChange,
      onEmacsStatusChange,
      onAction,
      onOpenCommandPalette,
      onOpenGlobalSearch,
      onOpenShortcuts,
      onSwitchBuffer,
      onUploadImage,
      onCreateWhiteboard,
      onOpenWhiteboard,
      onDropMarkdownFiles,
      onClickNote,
      onClearActiveNote,
      onMarginModeChange,
      docViewports,
      onViewportChange,
      notes,
      activeNoteId,
      sourceMode: settings.sourceMode,
      theme: settings.theme,
      showLineNumbersInCode: settings.showLineNumbersInCode,
      paragraphFirstLineIndent: settings.paragraphFirstLineIndent,
      docTitle,
      onRenameTitle,
      existingWikiTargets,
      onOpenWikiLink,
      onOpenWikiLinkInTab,
    };

    const getEditorScrollTop = useCallback(
      () => viewRef.current?.scrollDOM.scrollTop ?? 0,
      []
    );

    const syncMarginScrollTransform = useCallback(() => {
      const view = viewRef.current;
      const track = marginTrackRef.current;
      if (!view || !track) return;
      track.style.transform = `translate3d(0, ${-view.scrollDOM.scrollTop}px, 0)`;
    }, []);

    const recomputeMarginLayout = useCallback(() => {
      const view = viewRef.current;
      const host = hostRef.current;
      const currentNotes = callbacksRef.current.notes;
      if (!view || !host || currentNotes.length === 0) return;

      const hostRect = host.getBoundingClientRect();
      if (hostRect.width < 860) return;

      const contentRect = view.contentDOM.getBoundingClientRect();
      const padRight =
        parseFloat(window.getComputedStyle(view.contentDOM).paddingRight) || 0;
      const textRight = contentRect.right - hostRect.left - padRight;
      const railWidth = Math.min(252, Math.max(196, Math.floor(hostRect.width - textRight - 28)));
      const preferredLeft = textRight + 24;
      const maxLeft = Math.max(textRight + 12, hostRect.width - railWidth - 14);
      const railLeft = Math.round(Math.min(preferredLeft, maxLeft));

      const scrollRect = view.scrollDOM.getBoundingClientRect();
      const docTopOffset = Math.max(
        0,
        view.documentTop - scrollRect.top + view.scrollDOM.scrollTop
      );
      const docText = view.state.doc.toString();
      const docLen = view.state.doc.length;

      const nextAnchorY: Record<string, number> = {};
      const nextAnchorFrom: Record<string, number> = {};
      for (const note of currentNotes) {
        const anchor = findNoteAnchorInDoc(docText, note);
        if (!anchor) continue;
        const safePos = Math.max(0, Math.min(anchor.from, docLen));
        const block = view.lineBlockAt(safePos);
        nextAnchorY[note.id] = Math.max(16, Math.round(docTopOffset + block.top - 4));
        nextAnchorFrom[note.id] = safePos;
      }

      setMarginLayout((prev) => {
        const prevKeys = Object.keys(prev.anchorYMap);
        const nextKeys = Object.keys(nextAnchorY);
        const same =
          prev.railLeft === railLeft &&
          prev.railWidth === railWidth &&
          prevKeys.length === nextKeys.length &&
          nextKeys.every(
            (k) =>
              prev.anchorYMap[k] === nextAnchorY[k] &&
              prev.anchorFromMap[k] === nextAnchorFrom[k]
          );
        if (same) return prev;
        return {
          anchorYMap: nextAnchorY,
          anchorFromMap: nextAnchorFrom,
          railLeft,
          railWidth,
        };
      });
      syncMarginScrollTransform();
    }, [syncMarginScrollTransform]);

    const marginLayoutRafRef = useRef<number | null>(null);
    const scheduleRecomputeMarginLayout = useCallback(() => {
      if (marginLayoutRafRef.current !== null) return;
      marginLayoutRafRef.current = requestAnimationFrame(() => {
        marginLayoutRafRef.current = null;
        recomputeMarginLayout();
      });
    }, [recomputeMarginLayout]);

    const clearSelectionBubbleTimer = useCallback(() => {
      if (selectionBubbleTimerRef.current !== null) {
        clearTimeout(selectionBubbleTimerRef.current);
        selectionBubbleTimerRef.current = null;
      }
    }, []);

    const measureSelectionBubbleNow = useCallback(() => {
      const view = viewRef.current;
      if (!view) {
        setSelectionBubble(null);
        return;
      }
      const sel = view.state.selection.main;
      if (sel.from === sel.to) {
        setSelectionBubble(null);
        return;
      }
      const text = view.state.sliceDoc(sel.from, sel.to);
      if (!text.trim()) {
        setSelectionBubble(null);
        return;
      }
      // Never pop up Markdown Bold/Italic/Highlight bubble inside a fenced code block
      const cachedStruct = view.state.field(documentStructureField, false)?.structure;
      if (
        cachedStruct &&
        cachedStruct.codeBlocks.some((cb) => sel.from >= cb.from && sel.to <= cb.to)
      ) {
        setSelectionBubble(null);
        return;
      }

      let rect: SelectionRectBox | null = null;
      const domSel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (
        domSel &&
        domSel.rangeCount > 0 &&
        !domSel.isCollapsed &&
        domSel.anchorNode &&
        domSel.focusNode &&
        view.contentDOM.contains(domSel.anchorNode) &&
        view.contentDOM.contains(domSel.focusNode)
      ) {
        const domRect = domSel.getRangeAt(0).getBoundingClientRect();
        if (domRect.width > 0 || domRect.height > 0) {
          rect = {
            left: domRect.left,
            right: domRect.right,
            top: domRect.top,
            bottom: domRect.bottom,
          };
        }
      }

      if (!rect) {
        const c1 = view.coordsAtPos(sel.from);
        const c2 = view.coordsAtPos(sel.to);
        if (c1 && c2) {
          rect = {
            left: Math.min(c1.left, c2.left),
            right: Math.max(c1.right, c2.right),
            top: Math.min(c1.top, c2.top),
            bottom: Math.max(c1.bottom, c2.bottom),
          };
        }
      }

      if (!rect) {
        setSelectionBubble(null);
        return;
      }

      // Hide bubble cleanly if the selected text has been scrolled completely out of view
      const scrollerRect = view.scrollDOM.getBoundingClientRect();
      if (rect.bottom < scrollerRect.top + 4 || rect.top > scrollerRect.bottom - 4) {
        setSelectionBubble(null);
        return;
      }

      setSelectionBubble({
        from: sel.from,
        to: sel.to,
        text,
        rect,
      });
    }, []);

    const scheduleMeasureSelectionBubble = useCallback(
      (delayMs = 60) => {
        clearSelectionBubbleTimer();
        selectionBubbleTimerRef.current = setTimeout(() => {
          selectionBubbleTimerRef.current = null;
          if (!isSelectingPointerRef.current) {
            measureSelectionBubbleNow();
          }
        }, delayMs);
      },
      [clearSelectionBubbleTimer, measureSelectionBubbleNow]
    );

    // Hide selection bubble whenever explicit right-click ContextMenu opens
    useEffect(() => {
      if (contextMenuOpen) {
        awaitingMultiClickMouseMoveRef.current = null;
        clearSelectionBubbleTimer();
        setSelectionBubble(null);
      }
    }, [contextMenuOpen, clearSelectionBubbleTimer]);

    // Global pointermove / pointerup / touchend + iOS/Android `selectionchange` + visualViewport sync
    useEffect(() => {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;

      const onPointerMove = (e: PointerEvent) => {
        if (e.pointerType === 'touch') return;
        if (isSelectingPointerRef.current) {
          const meta = pointerPressMetaRef.current;
          if (
            !meta.movedDuringPress &&
            Math.hypot(e.clientX - meta.downX, e.clientY - meta.downY) >= 4
          ) {
            meta.movedDuringPress = true;
          }
          return;
        }

        const pending = awaitingMultiClickMouseMoveRef.current;
        if (pending && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) >= 4) {
          awaitingMultiClickMouseMoveRef.current = null;
          measureSelectionBubbleNow();
        }
      };

      const onPointerOrTouchEnd = (e: Event) => {
        if (!isSelectingPointerRef.current && !lastPointerTouchRef.current) return;
        isSelectingPointerRef.current = false;

        const isTouch = lastPointerTouchRef.current || isMobile;
        const meta = pointerPressMetaRef.current;

        // Desktop double/triple-click without mouse movement: keep editor uncluttered until the mouse actually moves
        if (!isTouch && meta.isMultiClick && !meta.movedDuringPress) {
          const pe = e as PointerEvent;
          awaitingMultiClickMouseMoveRef.current = {
            x: typeof pe.clientX === 'number' ? pe.clientX : meta.downX,
            y: typeof pe.clientY === 'number' ? pe.clientY : meta.downY,
          };
          clearSelectionBubbleTimer();
          setSelectionBubble(null);
          return;
        }

        awaitingMultiClickMouseMoveRef.current = null;
        scheduleMeasureSelectionBubble(isTouch ? 180 : 45);
      };

      const onSelectionChange = () => {
        const view = viewRef.current;
        if (!view) return;
        const domSel = window.getSelection();
        if (
          !domSel ||
          domSel.isCollapsed ||
          !domSel.anchorNode ||
          !view.contentDOM.contains(domSel.anchorNode)
        ) {
          return;
        }
        // On touch devices (iOS Safari / Android Chrome), dragging selection handles fires selectionchange
        if (isMobile || lastPointerTouchRef.current) {
          isSelectingPointerRef.current = false;
          scheduleMeasureSelectionBubble(170);
        }
      };

      const onViewportChange = () => {
        if (selectionBubbleVisibleRef.current) {
          measureSelectionBubbleNow();
        }
        const curView = viewRef.current;
        const activeAi = curView?.state.field(aiGhostStateField, false);
        if (curView && activeAi && (activeAi.phase !== 'idle' || activeAi.steeringOpen)) {
          measureAiAnchorCoords(curView, activeAi.anchorPos);
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerOrTouchEnd, { passive: true });
      window.addEventListener('touchend', onPointerOrTouchEnd, { passive: true });
      document.addEventListener('selectionchange', onSelectionChange);
      window.visualViewport?.addEventListener('resize', onViewportChange);
      window.visualViewport?.addEventListener('scroll', onViewportChange);

      return () => {
        clearSelectionBubbleTimer();
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerOrTouchEnd);
        window.removeEventListener('touchend', onPointerOrTouchEnd);
        document.removeEventListener('selectionchange', onSelectionChange);
        window.visualViewport?.removeEventListener('resize', onViewportChange);
        window.visualViewport?.removeEventListener('scroll', onViewportChange);
      };
    }, [isMobile, scheduleMeasureSelectionBubble, measureSelectionBubbleNow, clearSelectionBubbleTimer]);

    // Track editor host width to switch cleanly between inline right-margin notes & mobile sheet
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const measure = () => {
        const w = Math.round(host.getBoundingClientRect().width);
        if (w > 0) setHostWidth(w);
        scheduleRecomputeMarginLayout();
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(host);
      return () => ro.disconnect();
    }, [scheduleRecomputeMarginLayout]);

    useEffect(() => {
      callbacksRef.current.onMarginModeChange?.(canShowInlineMargin);
    }, [canShowInlineMargin]);

    useEffect(() => {
      scheduleRecomputeMarginLayout();
      // Re-measure right after the 180ms margin-left CSS transition settles
      const timer = setTimeout(scheduleRecomputeMarginLayout, 210);
      return () => clearTimeout(timer);
    }, [
      hasInlineMarginNotes,
      hasInlineLeftOutline,
      outlineOpen,
      notes,
      content,
      docId,
      docTitle,
      hostWidth,
      settings.maxEditorWidth,
      settings.fontSize,
      settings.lineHeight,
      settings.cjkFont,
      settings.latinFont,
      settings.sourceMode,
      scheduleRecomputeMarginLayout,
    ]);

    // Compartments for zero-recreation dynamic mode reconfiguration
    const compartmentsRef = useRef({
      livePreview: new Compartment(),
      noteDecorations: new Compartment(),
      focusMode: new Compartment(),
      typewriterMode: new Compartment(),
      emacsMode: new Compartment(),
      typoraKeymap: new Compartment(),
      wordWrap: new Compartment(),
      sourceGutter: new Compartment(),
    });

    const buildNoteDecorationsExtension = (sourceMode: boolean) =>
      createNoteDecorationsExtension({
        activeNoteId: callbacksRef.current.activeNoteId,
        sourceMode,
        onClickNote: (noteId, kind) => callbacksRef.current.onClickNote?.(noteId, kind),
      });

    const buildLivePreviewExtension = (sourceMode: boolean) => {
      if (sourceMode) {
        return EditorView.editorAttributes.of({ class: 'cm-source-mode' });
      }
      return createLivePreviewExtension({
        theme: callbacksRef.current.theme,
        showLineNumbersInCode: callbacksRef.current.showLineNumbersInCode,
        paragraphFirstLineIndent: callbacksRef.current.paragraphFirstLineIndent,
        documentTitle: callbacksRef.current.docTitle,
        onRenameDocumentTitle: (nextTitle: string) =>
          callbacksRef.current.onRenameTitle?.(nextTitle),
        getImageUrl: async (src: string) => {
          if (src.startsWith('idb://')) {
            return await resolveImageUrl(src);
          }
          if (isOssMediaUrl(src)) {
            return await resolveDirectOssUrl(src);
          }
          return src;
        },
        onOpenLink: (href: string) => {
          if (isOssMediaUrl(href)) {
            void resolveDirectOssUrl(href).then((directUrl) => {
              window.open(directUrl, '_blank', 'noopener,noreferrer');
            });
            return;
          }
          if (/^(https?:|mailto:)/i.test(href)) {
            window.open(href, '_blank', 'noopener,noreferrer');
          }
        },
        existingWikiTargets: callbacksRef.current.existingWikiTargets,
        onOpenWikiLink: (target: string) => {
          setWikiHover(null);
          callbacksRef.current.onOpenWikiLink?.(target);
        },
        onOpenWikiLinkInTab: (target: string) => {
          setWikiHover(null);
          callbacksRef.current.onOpenWikiLinkInTab?.(target);
        },
        onJumpToLine: (line: number) => {
          const view = viewRef.current;
          if (!view) return;
          scrollEditorToLine(view, line, {
            topOffset: 28,
            isDocTitle: false,
          });
        },
      });
    };

    const buildEmacsExtension = (enabled: boolean) => {
      if (!enabled) return [];
      return createEmacsExtension({
        onStatusChange: (status) => callbacksRef.current.onEmacsStatusChange(status),
        onOpenCommandPalette: () => callbacksRef.current.onOpenCommandPalette(),
        onOpenShortcuts: () => callbacksRef.current.onOpenShortcuts(),
        onAction: (action) => callbacksRef.current.onAction(action),
        onSwitchBuffer: () => callbacksRef.current.onSwitchBuffer(),
      });
    };

    const insertUploadedMedia = async (view: EditorView, file: File) => {
      if (!callbacksRef.current.onUploadImage) return;
      const isImage = (file.type || '').startsWith('image/');
      const isOffice = isOfficeFileName(file.name || '');
      const isPdf =
        isPdfFileName(file.name || '') || (file.type || '').toLowerCase() === 'application/pdf';
      const isStandaloneDoc = isOffice || isPdf;
      const displayName = file.name || (isImage ? 'image' : 'file');
      const pos = view.state.selection.main.from;
      const curLine = view.state.doc.lineAt(pos);
      const needsLeadingNewline = isStandaloneDoc && pos > curLine.from;
      const placeholder = isImage
        ? `![Uploading ${displayName} → OSS...]()\n`
        : isStandaloneDoc
          ? `${needsLeadingNewline ? '\n' : ''}[Uploading ${displayName} → OSS...]()\n`
          : `[Uploading ${displayName} → OSS...]()`;
      view.dispatch({
        changes: { from: pos, to: view.state.selection.main.to, insert: placeholder },
      });
      try {
        const res = await callbacksRef.current.onUploadImage(file, file.name);
        const url = typeof res === 'string' ? res : res.url;
        const finalName = typeof res === 'string' ? displayName : res.filename || displayName;
        const sizeBytes = typeof res === 'string' ? file.size : res.uploadedBytes;
        // Immediately seed L1+L2 local IndexedDB cache for uploaded Office & PDF files so
        // inline rendering and future page reloads consume 0 bytes of OSS download traffic!
        if (isStandaloneDoc && url) {
          try {
            const uploadedBuf = await file.arrayBuffer();
            putCachedOfficeBuffer(
              url,
              uploadedBuf,
              file.type || (isPdf ? 'application/pdf' : undefined)
            );
          } catch {
            // Non-fatal: cache will populate on first read
          }
        }
        const alt = finalName.replace(/\.[^.]+$/, '');
        const markdownSnippet = isImage
          ? `![${alt}](${url})\n`
          : isPdf
            ? `${needsLeadingNewline ? '\n' : ''}${buildPdfAttachmentLine(finalName, sizeBytes, url)}\n`
            : isOffice
              ? `${needsLeadingNewline ? '\n' : ''}${buildOfficeAttachmentLine(finalName, sizeBytes, url)}\n`
              : `[📎 ${finalName} (${formatFileSize(sizeBytes)})](${url})`;

        const currentText = view.state.doc.toString();
        const idx = currentText.indexOf(placeholder);
        if (idx !== -1) {
          view.dispatch({
            changes: {
              from: idx,
              to: idx + placeholder.length,
              insert: markdownSnippet,
            },
          });
        }
      } catch {
        const currentText = view.state.doc.toString();
        const idx = currentText.indexOf(placeholder);
        if (idx !== -1) {
          view.dispatch({
            changes: { from: idx, to: idx + placeholder.length, insert: '' },
          });
        }
      }
    };

    const createAndInsertBlankOffice = async (view: EditorView, kind: OfficeKind) => {
      const meta = getOfficeMeta(kind);
      const pos = view.state.selection.main.from;
      const curLine = view.state.doc.lineAt(pos);
      const needsLeadingNewline = pos > curLine.from;
      const placeholder = `${needsLeadingNewline ? '\n' : ''}[正在创建空白 ${meta.label}...]()\n`;
      const targetDocId = currentDocIdRef.current;

      view.dispatch({
        changes: { from: pos, to: view.state.selection.main.to, insert: placeholder },
      });

      try {
        const blank = await createBlankOfficeDocument(kind);
        const fallbackFn = callbacksRef.current.onUploadImage
          ? async (blob: File | Blob, name?: string) => {
              const r = await callbacksRef.current.onUploadImage!(blob, name);
              return typeof r === 'string' ? r : r.url;
            }
          : undefined;

        const saved = await saveOfficeBytesToOss(
          blank.bytes,
          blank.filename,
          blank.mimeType,
          fallbackFn
        );

        const activeView = viewRef.current;
        if (!activeView || currentDocIdRef.current !== targetDocId) return;

        const markdownLine = buildOfficeAttachmentLine(saved.filename, saved.sizeBytes, saved.url);
        const snippet = `${needsLeadingNewline ? '\n' : ''}${markdownLine}\n`;
        const currentText = activeView.state.doc.toString();
        const idx = currentText.indexOf(placeholder);
        let insertedLineNumber: number | undefined;

        if (idx !== -1) {
          activeView.dispatch({
            changes: { from: idx, to: idx + placeholder.length, insert: snippet },
          });
          const linePos = idx + (needsLeadingNewline ? 1 : 0);
          insertedLineNumber = activeView.state.doc.lineAt(
            Math.max(0, Math.min(linePos, activeView.state.doc.length))
          ).number;
        }

        // Open the Office Studio immediately so the user can edit right away
        setOfficeEditRequest({
          kind,
          format: meta.defaultExt,
          url: saved.url,
          title: saved.filename,
          sizeLabel: formatFileSize(saved.sizeBytes),
          lineNumber: insertedLineNumber,
        });
      } catch {
        const activeView = viewRef.current;
        if (!activeView) return;
        const currentText = activeView.state.doc.toString();
        const idx = currentText.indexOf(placeholder);
        if (idx !== -1) {
          activeView.dispatch({
            changes: { from: idx, to: idx + placeholder.length, insert: '' },
          });
        }
      }
    };

    const handleOfficeSaved = useCallback((payload: OfficeSavedPayload) => {
      const view = viewRef.current;
      if (!view) return;
      const docText = view.state.doc.toString();
      const target = locateOfficeAttachmentLine(docText, payload.oldUrl, payload.lineNumber);
      if (!target) return;
      const nextLine = buildOfficeAttachmentLine(
        payload.filename,
        payload.sizeBytes,
        payload.newUrl
      );
      view.dispatch({
        changes: { from: target.from, to: target.to, insert: nextLine },
        userEvent: 'input.office.save',
      });
    }, []);

    const executeSlashCommand = useCallback((item: SlashCommandItem) => {
      const view = viewRef.current;
      const trigger = slashStateRef.current;
      if (!view || !trigger) return;

      const docLen = view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(trigger.from, docLen));
      const safeTo = Math.max(safeFrom, Math.min(trigger.to, docLen));

      setSlashState(null);
      setSlashSelectedIdx(0);

      if (item.exec.kind === 'snippet') {
        const offset = item.exec.cursorOffset ?? item.exec.insert.length;
        view.dispatch({
          changes: { from: safeFrom, to: safeTo, insert: item.exec.insert },
          selection: { anchor: safeFrom + offset },
          scrollIntoView: true,
        });
        view.contentDOM.focus({ preventScroll: true });
        return;
      }

      if (item.exec.kind === 'date') {
        const now = new Date();
        const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
          now.getDate()
        ).padStart(2, '0')}`;
        view.dispatch({
          changes: { from: safeFrom, to: safeTo, insert: iso },
          selection: { anchor: safeFrom + iso.length },
          scrollIntoView: true,
        });
        view.contentDOM.focus({ preventScroll: true });
        return;
      }

      // First strip `/query` trigger text
      view.dispatch({
        changes: { from: safeFrom, to: safeTo, insert: '' },
        selection: { anchor: safeFrom },
      });

      if (item.exec.kind === 'uploadImage') {
        slashUploadInputRef.current?.click();
        return;
      }

      if (item.exec.kind === 'uploadPptx') {
        slashPptxInputRef.current?.click();
        return;
      }

      if (item.exec.kind === 'uploadWord') {
        slashWordInputRef.current?.click();
        return;
      }

      if (item.exec.kind === 'uploadExcel') {
        slashExcelInputRef.current?.click();
        return;
      }

      if (item.exec.kind === 'uploadPdf') {
        slashPdfInputRef.current?.click();
        return;
      }

      if (item.exec.kind === 'createOffice') {
        void createAndInsertBlankOffice(view, item.exec.officeKind);
        return;
      }

      if (item.exec.kind === 'createWhiteboard') {
        const creator = callbacksRef.current.onCreateWhiteboard;
        if (!creator) return;
        const targetDocId = currentDocIdRef.current;
        void creator().then((created) => {
          if (!created) return;
          const activeView = viewRef.current;
          if (!activeView || currentDocIdRef.current !== targetDocId) return;
          const curDoc = activeView.state.doc.toString();
          const curPos = Math.max(
            0,
            Math.min(activeView.state.selection.main.head, curDoc.length)
          );
          const md = buildWhiteboardMarkdown(created.title, created.id);
          const { nextContent, cursorPos } = spliceBlockAtCursor(
            curDoc,
            curPos,
            curPos,
            md
          );
          const changes = computeMinimalTextChanges(curDoc, nextContent);
          activeView.dispatch({
            changes,
            selection: { anchor: cursorPos },
            scrollIntoView: true,
          });
          activeView.contentDOM.focus({ preventScroll: true });
        });
        return;
      }

      if (item.exec.kind === 'action') {
        callbacksRef.current.onAction(item.exec.action);
      }
    }, []);
    const executeSlashCommandRef = useRef(executeSlashCommand);
    executeSlashCommandRef.current = executeSlashCommand;

    // Mount CodeMirror 6 once
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      const comp = compartmentsRef.current;

      const domHandlers = EditorView.domEventHandlers({
        compositionend(_event, view) {
          // Chinese / Japanese / Korean IME commits often dispatch docChanged while
          // view.composing is still true; schedule auto-trigger once composition finishes.
          if (aiPendingAfterComposeRef.current) {
            aiPendingAfterComposeRef.current = false;
            window.requestAnimationFrame(() => {
              if (viewRef.current === view) {
                scheduleAiAutoTrigger(view);
              }
            });
          }
          return false;
        },
        keydown(event) {
          const activePasteUrl = pasteUrlStateRef.current;
          if (activePasteUrl) {
            if (event.key === 'Escape') {
              event.preventDefault();
              setPasteUrlState(null);
              pasteUrlKeyboardNavRef.current = false;
              return true;
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              pasteUrlKeyboardNavRef.current = true;
              setPasteUrlSelectedIdx((i) => (i + 1) % PASTE_URL_MODES.length);
              return true;
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              pasteUrlKeyboardNavRef.current = true;
              setPasteUrlSelectedIdx(
                (i) => (i - 1 + PASTE_URL_MODES.length) % PASTE_URL_MODES.length
              );
              return true;
            }
            if (
              event.key === 'Enter' &&
              (pasteUrlKeyboardNavRef.current || pasteUrlIdxRef.current > 0)
            ) {
              event.preventDefault();
              const chosenMode = PASTE_URL_MODES[pasteUrlIdxRef.current] ?? 'url';
              applyPasteUrlModeRef.current(chosenMode);
              return true;
            }
          }

          const activeSlash = slashStateRef.current;
          if (!activeSlash) return false;
          const items = slashItemsRef.current;

          if (event.key === 'Escape') {
            event.preventDefault();
            setSlashState(null);
            return true;
          }
          if (event.key === 'ArrowDown' && items.length > 0) {
            event.preventDefault();
            setSlashSelectedIdx((i) => (i + 1) % items.length);
            return true;
          }
          if (event.key === 'ArrowUp' && items.length > 0) {
            event.preventDefault();
            setSlashSelectedIdx((i) => (i - 1 + items.length) % items.length);
            return true;
          }
          if ((event.key === 'Enter' || event.key === 'Tab') && items.length > 0) {
            event.preventDefault();
            const chosen = items[Math.min(slashIdxRef.current, items.length - 1)];
            if (chosen) {
              executeSlashCommandRef.current(chosen);
            }
            return true;
          }
          return false;
        },
        mousedown(event, view) {
          const target = event.target as HTMLElement | null;
          // Clicking normal document text outside a note anchor gently clears active note card focus
          if (
            event.button === 0 &&
            target &&
            !target.closest('.cm-md-note-anchor, .cm-md-unknown-anchor, .typomark-margin-note')
          ) {
            callbacksRef.current.onClearActiveNote?.();
          }

          // Ignore mouse interactions on the read-only filename H1 header or floating outline
          if (
            target?.closest(
              '.cm-md-doc-title, .typomark-doc-outline-rail, .typomark-doc-outline-popover'
            )
          ) {
            return false;
          }

          // 1. Click in the empty space below the last line:
          //    If the last visible content line is non-empty, automatically append a new blank line!
          if (
            event.button === 0 &&
            event.detail === 1 &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            // Never intercept clicks on any rendered text line or widget — only truly empty canvas below
            if (
              target &&
              target.closest(
                '.cm-line, .cm-md-block-shell, .cm-md-table-widget, .cm-md-code-toolbar, .cm-vs-code-widget, .cm-md-mermaid-widget, .cm-md-html-widget, .cm-md-toc-widget, .cm-md-math-block, .cm-md-hr-wrap, .cm-md-image-widget, .cm-md-whiteboard-widget, .cm-md-pptx-widget, .cm-md-office-widget, .cm-md-pdf-widget, .cm-md-linkcard-widget, .cm-md-doc-title, .typomark-standby-clock, button, input, a'
              )
            ) {
              return false;
            }

            const docText = view.state.doc.toString();
            const notesRange = findNotesCommentRange(docText);
            // Determine effective end of visible document content (before trailing hidden notes block)
            let effectiveEndPos = view.state.doc.length;
            if (notesRange && notesRange.from > 0) {
              effectiveEndPos = notesRange.from;
              while (effectiveEndPos > 0 && docText[effectiveEndPos - 1] === '\n') {
                effectiveEndPos -= 1;
              }
            }

            const lastLine = view.state.doc.lineAt(effectiveEndPos);
            const lastCoords = view.coordsAtPos(lastLine.to);
            const lastDomChild = view.contentDOM.lastElementChild;
            const lastDomBottom = lastDomChild
              ? lastDomChild.getBoundingClientRect().bottom
              : 0;
            const contentBottom = Math.max(lastCoords?.bottom ?? 0, lastDomBottom);

            if (contentBottom > 0 && event.clientY > contentBottom + 8) {
              event.preventDefault();
              if (lastLine.text.trim().length > 0) {
                const insertPos = lastLine.to;
                view.dispatch({
                  changes: { from: insertPos, to: insertPos, insert: '\n' },
                  selection: { anchor: insertPos + 1 },
                  scrollIntoView: true,
                });
              } else {
                view.dispatch({
                  selection: { anchor: lastLine.to },
                  scrollIntoView: true,
                });
              }
              view.focus();
              return true;
            }
          }

          return false;
        },
        paste(event, view) {
          const items = event.clipboardData?.items;
          if (items) {
            for (const item of Array.from(items)) {
              if (item.kind === 'file') {
                const file = item.getAsFile();
                if (file) {
                  event.preventDefault();
                  void insertUploadedMedia(view, file);
                  return true;
                }
              }
            }
          }

          // Smart Paste URL over Selection -> automatically wraps as [selectedText](url)
          const sel = view.state.selection.main;
          const pastedText = event.clipboardData?.getData('text/plain') || '';
          if (sel.from !== sel.to) {
            const selectedText = view.state.sliceDoc(sel.from, sel.to);
            const wrapped = buildPasteUrlLink(selectedText, pastedText);
            if (wrapped) {
              event.preventDefault();
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: wrapped },
                selection: { anchor: sel.from + wrapped.length },
                scrollIntoView: true,
              });
              return true;
            }
          } else if (!aiMetaRef.current.sourceMode) {
            // Notion-style Paste URL Popover when pasting a standalone web URL on an empty line
            const trimmedUrl = pastedText.trim();
            if (isEligibleForPasteUrlMenu(trimmedUrl)) {
              const line = view.state.doc.lineAt(sel.from);
              const isBlankLine = line.text.trim().length === 0;
              const insideFence = view.state
                .field(documentStructureField, false)
                ?.structure?.protectedLines.has(line.number);
              if (isBlankLine && !insideFence) {
                event.preventDefault();
                const insertFrom = sel.from;
                const insertTo = insertFrom + trimmedUrl.length;
                view.dispatch({
                  changes: { from: insertFrom, to: insertFrom, insert: trimmedUrl },
                  selection: { anchor: insertTo },
                  scrollIntoView: true,
                });
                requestAnimationFrame(() => {
                  if (viewRef.current !== view) return;
                  const coords =
                    view.coordsAtPos(insertFrom) ?? view.coordsAtPos(insertTo);
                  if (!coords) return;
                  pasteUrlKeyboardNavRef.current = false;
                  setPasteUrlSelectedIdx(0);
                  setPasteUrlState({
                    url: trimmedUrl,
                    from: insertFrom,
                    to: insertTo,
                    rect: {
                      left: coords.left,
                      right: coords.right,
                      top: coords.top,
                      bottom: coords.bottom,
                    },
                  });
                });
                return true;
              }
            }
          }

          return false;
        },
        drop(event, view) {
          dragDepthRef.current = 0;
          setIsDraggingFiles(false);
          const files = event.dataTransfer?.files;
          if (!files || files.length === 0) return false;

          const mediaFiles: File[] = [];
          const mdFiles: File[] = [];
          for (const f of Array.from(files)) {
            if (/\.(md|markdown)$/i.test(f.name) && !f.type.startsWith('image/')) {
              mdFiles.push(f);
            } else {
              mediaFiles.push(f);
            }
          }

          if (mediaFiles.length > 0) {
            event.preventDefault();
            for (const item of mediaFiles) {
              void insertUploadedMedia(view, item);
            }
            return true;
          }

          if (mdFiles.length > 0 && callbacksRef.current.onDropMarkdownFiles) {
            event.preventDefault();
            void Promise.all(
              mdFiles.map(async (f) => ({
                title: f.name,
                content: await f.text(),
              }))
            ).then((loaded) => callbacksRef.current.onDropMarkdownFiles?.(loaded));
            return true;
          }

          return false;
        },
      });

      let saveCursorTimer: ReturnType<typeof setTimeout> | null = null;
      const persistCurrentCursorNow = (
        targetView: EditorView,
        targetDocId: string,
        force = false
      ) => {
        if (!targetDocId) return;
        if (!force && (!userInteractedDocRef.current || isRestoringViewportRef.current)) return;
        const vp = computeViewportSnapshot(targetView);
        saveCursorToStorage(targetDocId, vp);
        callbacksRef.current.onViewportChange?.(targetDocId, vp);
      };
      const schedulePersistCursor = (targetView: EditorView) => {
        if (isRestoringViewportRef.current || !userInteractedDocRef.current) return;
        if (saveCursorTimer !== null) clearTimeout(saveCursorTimer);
        saveCursorTimer = setTimeout(() => {
          saveCursorTimer = null;
          persistCurrentCursorNow(targetView, currentDocIdRef.current);
        }, 160);
      };

      const updateListener = EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const nextText = update.state.doc.toString();
          lastEmittedContentRef.current = nextText;
          callbacksRef.current.onChange(nextText);
          awaitingMultiClickMouseMoveRef.current = null;
          clearSelectionBubbleTimer();
          setSelectionBubble(null);
        }
        if (update.selectionSet || update.docChanged) {
          const sel = update.state.selection.main;
          const lineNum = update.state.doc.lineAt(sel.head).number;
          callbacksRef.current.onActiveLineChange(lineNum);
          setScrollSpyLine(null);
          const isUserTxn = update.transactions.some(
            (tr) =>
              tr.isUserEvent('select') ||
              tr.isUserEvent('input') ||
              tr.isUserEvent('delete') ||
              tr.isUserEvent('undo') ||
              tr.isUserEvent('redo')
          );
          if (isUserTxn) {
            userInteractedDocRef.current = true;
            cancelViewportRestore();
            schedulePersistCursor(update.view);
          }

          // Slash command menu detection (`/`) on collapsed caret
          if (sel.from === sel.to && !callbacksRef.current.sourceMode) {
            const structure = update.state.field(documentStructureField, false);
            const trigger = detectSlashTrigger(
              update.state.doc.toString(),
              sel.head,
              structure?.structure?.protectedLines
            );
            if (trigger) {
              const coords =
                update.view.coordsAtPos(trigger.from) ??
                update.view.coordsAtPos(sel.head);
              if (coords) {
                setSlashState((prev) => {
                  if (!prev || prev.query !== trigger.query) {
                    setSlashSelectedIdx(0);
                  }
                  return {
                    from: trigger.from,
                    to: trigger.to,
                    query: trigger.query,
                    rect: {
                      left: coords.left,
                      right: coords.right,
                      top: coords.top,
                      bottom: coords.bottom,
                    },
                  };
                });
              } else {
                setSlashState(null);
              }
            } else if (slashStateRef.current) {
              setSlashState(null);
            }
          } else if (slashStateRef.current) {
            setSlashState(null);
          }

          if (update.docChanged && pasteUrlStateRef.current) {
            setPasteUrlState(null);
            pasteUrlKeyboardNavRef.current = false;
          }

          if (update.selectionSet && !update.docChanged) {
            if (sel.from === sel.to) {
              awaitingMultiClickMouseMoveRef.current = null;
              clearSelectionBubbleTimer();
              setSelectionBubble(null);
            } else if (
              !isSelectingPointerRef.current &&
              !awaitingMultiClickMouseMoveRef.current
            ) {
              scheduleMeasureSelectionBubble(lastPointerTouchRef.current ? 170 : 95);
            }
          }
        }
        if (
          update.docChanged ||
          update.selectionSet ||
          update.geometryChanged ||
          update.viewportChanged
        ) {
          scheduleRecomputeMarginLayout();
        }

        // Sync AI Ghost Text FSM state -> React floating switcher & schedule smart auto-trigger
        const nextAi = update.state.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
        const prevAi = update.startState.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
        if (nextAi !== prevAi) {
          setAiGhostUi(nextAi);
          if (nextAi.phase === 'idle' && !nextAi.steeringOpen) {
            setAiAnchorCoords(null);
            setAiTabYieldsToIndent(false);
            if (prevAi.phase === 'loading' || prevAi.phase === 'streaming') {
              cancelAiInFlight();
            }
          } else {
            const intent = resolveTabIntent(update.state, nextAi, {
              aiAvailable:
                isByokDirectReady(aiByokRef.current) || Boolean(aiStatusRef.current?.available),
              aiEnabled: aiMetaRef.current.aiEnabled,
            });
            setAiTabYieldsToIndent(intent === 'native-indent');
            const targetView = update.view;
            const anchor = nextAi.anchorPos;
            measureAiAnchorCoords(targetView, anchor);
            // Re-measure on next animation frame after CM6 paints multi-line .cm-ai-ghost-text
            window.requestAnimationFrame(() => {
              if (viewRef.current === targetView) {
                measureAiAnchorCoords(targetView, anchor);
              }
            });
          }
        }

        if (update.docChanged) {
          const isAcceptedCompletion = update.transactions.some((tr) =>
            tr.isUserEvent('input.complete')
          );
          const isUserInput = update.transactions.some(
            (tr) => tr.isUserEvent('input') && !tr.isUserEvent('input.complete')
          );
          if (isAcceptedCompletion) {
            // Cursor-Tab style continuous flow: immediately chain next round of suggestions
            // after a crisp 220ms pause so users can Tab -> Tab -> Tab effortlessly!
            aiPendingAfterComposeRef.current = false;
            if (aiAbortRef.current) {
              aiAbortRef.current.abort();
              aiAbortRef.current = null;
            }
            scheduleAiAutoTrigger(update.view, 220);
          } else if (isUserInput) {
            if (update.view.composing) {
              // Defer until compositionend fires so Chinese/Japanese IME commits trigger smoothly
              aiPendingAfterComposeRef.current = true;
              if (aiDebounceTimerRef.current !== null) {
                clearTimeout(aiDebounceTimerRef.current);
                aiDebounceTimerRef.current = null;
              }
            } else {
              aiPendingAfterComposeRef.current = false;
              scheduleAiAutoTrigger(update.view);
            }
          } else {
            aiPendingAfterComposeRef.current = false;
            if (aiDebounceTimerRef.current !== null) {
              clearTimeout(aiDebounceTimerRef.current);
              aiDebounceTimerRef.current = null;
            }
          }
        } else if (update.selectionSet && aiDebounceTimerRef.current !== null) {
          clearTimeout(aiDebounceTimerRef.current);
          aiDebounceTimerRef.current = null;
        }
      });

      const savedInitial = resolveBestSavedViewport(docId);
      const fallbackStart = computeBodyStartOffset(content);
      const initialAnchor = savedInitial
        ? Math.max(0, Math.min(savedInitial.anchor, content.length))
        : fallbackStart;
      const initialHead = savedInitial
        ? Math.max(0, Math.min(savedInitial.head, content.length))
        : fallbackStart;

      const state = EditorState.create({
        doc: content,
        selection: { anchor: initialAnchor, head: initialHead },
        extensions: [
          history(),
          drawSelection(),
          selectionHighlightOverlayExtension,
          createSmartWordSelectionExtension(),
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          createModernSearchExtension({
            onEscalateToGlobalSearch: (q) => callbacksRef.current.onOpenGlobalSearch?.(q),
          }),
          createMarkdownLanguageSupport(),
          createMarkdownHighlightExtension(),
          comp.noteDecorations.of(buildNoteDecorationsExtension(settings.sourceMode)),
          comp.livePreview.of(buildLivePreviewExtension(settings.sourceMode)),
          comp.sourceGutter.of(settings.sourceMode ? lineNumbers() : []),
          comp.focusMode.of(settings.focusMode ? createFocusModeExtension() : []),
          comp.typewriterMode.of(
            settings.typewriterMode ? createTypewriterExtension() : []
          ),
          comp.emacsMode.of(buildEmacsExtension(settings.emacsMode)),
          createAiInlineCompletionExtension({
            getAiFlags: () => ({
              aiAvailable:
                isByokDirectReady(aiByokRef.current) || Boolean(aiStatusRef.current?.available),
              aiEnabled: aiMetaRef.current.aiEnabled,
            }),
            onTriggerNow: (v) => {
              const sel = v.state.selection.main;
              if (sel.empty) {
                requestAiCompletion(v, { anchorPos: sel.head });
              }
            },
            onOpenSteering: (v) => openAiSteeringAtCursor(v),
            onDismiss: (v) => dismissAiGhost(v),
            onAccepted: () => {
              // Do NOT cancel aiDebounceTimerRef here — updateListener just scheduled the
              // 220ms chained next-completion for continuous Tab -> Tab -> Tab writing!
              if (aiAbortRef.current) {
                aiAbortRef.current.abort();
                aiAbortRef.current = null;
              }
              setAiGhostUi(INITIAL_AI_GHOST_STATE);
              setAiAnchorCoords(null);
              setAiTabYieldsToIndent(false);
            },
            onProseIndent: (v, direction) => {
              if (callbacksRef.current.sourceMode) return false;
              const sel = v.state.selection.main;
              if (!sel.empty) return false;
              const line = v.state.doc.lineAt(sel.head);
              const leadMatch = /^([ \t\u3000]+)(?=\S)/.exec(line.text);
              if (leadMatch) {
                v.dispatch({
                  changes: {
                    from: line.from,
                    to: line.from + leadMatch[1].length,
                    insert: '',
                  },
                  selection: { anchor: line.from },
                  userEvent: 'delete.indent',
                });
              }
              if (direction === 'indent') {
                if (!callbacksRef.current.paragraphFirstLineIndent) {
                  callbacksRef.current.onAction('view.toggleParagraphIndent');
                }
                return true;
              }
              // Shift-Tab at paragraph start: if we already stripped stray leading spaces, stop there;
              // otherwise disable global Chinese paragraph first-line indent cleanly.
              if (!leadMatch && callbacksRef.current.paragraphFirstLineIndent) {
                callbacksRef.current.onAction('view.toggleParagraphIndent');
              }
              return true;
            },
          }),
          comp.typoraKeymap.of(
            createTyporaKeymapExtension({
              onAction: (action) => callbacksRef.current.onAction(action),
              autoPair: settings.autoPairMarkdown,
              emacsMode: settings.emacsMode,
            })
          ),
          comp.wordWrap.of(settings.wordWrap ? EditorView.lineWrapping : []),
          EditorView.scrollMargins.of(() => ({ top: 56, bottom: 140 })),
          keymap.of([
            {
              key: 'Backspace',
              run: (v) => {
                if (callbacksRef.current.sourceMode) return false;
                const sel = v.state.selection.main;
                if (!sel.empty) return false;
                const line = v.state.doc.lineAt(sel.head);
                const collapsedLen = getParagraphCollapsedLeadingSpaceLength(
                  line.text,
                  callbacksRef.current.paragraphFirstLineIndent
                );
                if (collapsedLen > 0 && sel.head === line.from + collapsedLen) {
                  v.dispatch({
                    changes: { from: line.from, to: line.from + collapsedLen, insert: '' },
                    selection: { anchor: line.from },
                    userEvent: 'delete.backward',
                  });
                  return true;
                }
                return false;
              },
            },
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
            ...defaultKeymap,
          ]),
          domHandlers,
          updateListener,
        ],
      });

      const view = new EditorView({
        state,
        parent: host,
      });

      viewRef.current = view;
      currentDocIdRef.current = docId;
      lastEmittedContentRef.current = content;

      // Direct-DOM 120fps reading progress hairline (zero React re-renders per scroll frame)
      const syncReadingProgress = () => {
        const bar = readingProgressBarRef.current;
        if (!bar) return;
        const scroller = view.scrollDOM;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        if (maxScroll <= 40 || scroller.scrollTop <= 16) {
          bar.style.opacity = '0';
          bar.style.transform = 'scaleX(0)';
          return;
        }
        const ratio = Math.min(1, Math.max(0, scroller.scrollTop / maxScroll));
        bar.style.opacity = '0.88';
        bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
      };

      // Persist scroll position as user scrolls, drive Outline Scroll-Spy & keep margin notes locked at 120fps
      let scrollSpyRaf: number | null = null;
      const onScroll = () => {
        syncMarginScrollTransform();
        syncReadingProgress();
        setOlMarkerPopover(null);
        setHoverSlideBreak(null);
        setFlagHovered(false);
        if (slashStateRef.current) {
          setSlashState(null);
        }
        if (pasteUrlStateRef.current) {
          setPasteUrlState(null);
          pasteUrlKeyboardNavRef.current = false;
        }
        if (selectionBubbleVisibleRef.current) {
          measureSelectionBubbleNow();
        }
        const activeAi = view.state.field(aiGhostStateField, false);
        if (activeAi && (activeAi.phase !== 'idle' || activeAi.steeringOpen)) {
          measureAiAnchorCoords(view, activeAi.anchorPos);
        }
        if (scrollSpyRaf === null) {
          scrollSpyRaf = requestAnimationFrame(() => {
            scrollSpyRaf = null;
            if (viewRef.current !== view) return;
            try {
              const topBlock = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 48);
              const topLine = view.state.doc.lineAt(topBlock.from).number;
              setScrollSpyLine((prev) => (prev === topLine ? prev : topLine));
            } catch {
              // Ignore during unmount
            }
          });
        }
        if (!isRestoringViewportRef.current) {
          userInteractedDocRef.current = true;
          schedulePersistCursor(view);
        }
      };
      const onUserInteract = () => {
        userInteractedDocRef.current = true;
        if (isRestoringViewportRef.current) {
          cancelViewportRestore();
        }
      };
      const onImageLightbox = (event: Event) => {
        const custom = event as CustomEvent<LightboxImagePayload>;
        if (custom.detail?.src) {
          setLightboxImage(custom.detail);
        }
      };
      const onPptxFullscreen = (event: Event) => {
        const custom = event as CustomEvent<PptxFullscreenEventDetail>;
        if (custom.detail?.url) {
          setFullscreenPptx(custom.detail);
        }
      };
      const onPdfFullscreen = (event: Event) => {
        const custom = event as CustomEvent<PdfFullscreenEventDetail>;
        if (custom.detail?.url) {
          setFullscreenPdf(custom.detail);
        }
      };
      const onOfficeEdit = (event: Event) => {
        const custom = event as CustomEvent<OfficeEditRequest>;
        if (custom.detail?.url) {
          setOfficeEditRequest(custom.detail);
        }
      };
      const onWhiteboardOpen = (event: Event) => {
        const custom = event as CustomEvent<{ boardId: string; title?: string }>;
        if (custom.detail?.boardId) {
          persistCurrentCursorNow(view, currentDocIdRef.current);
          callbacksRef.current.onOpenWhiteboard?.(
            custom.detail.boardId,
            custom.detail.title
          );
        }
      };
      const onOlMarkerClick = (event: Event) => {
        const custom = event as CustomEvent<{ lineNumber: number; rect: DOMRect }>;
        const detail = custom.detail;
        if (!detail || typeof detail.lineNumber !== 'number' || !detail.rect) return;
        const info = getOrderedListRunInfo(view.state.doc, detail.lineNumber);
        if (!info) return;
        setOlMarkerPopover({
          info,
          anchorRect: {
            left: detail.rect.left,
            top: detail.rect.top,
            bottom: detail.rect.bottom,
            right: detail.rect.right,
          },
        });
      };
      const onBeforeUnload = () => persistCurrentCursorNow(view, currentDocIdRef.current);
      const onFontsLoaded = () => {
        if (viewRef.current === view) {
          view.requestMeasure();
          const pending = pendingRestoreRef.current;
          if (pending && isRestoringViewportRef.current && pending.docId === currentDocIdRef.current) {
            requestAnimationFrame(() => applyViewportScrollOnce(view, pending.saved));
          }
        }
      };

      // Hover-intent preview popover for [[Concept]] wiki-link pills (desktop)
      const clearWikiTimers = () => {
        if (wikiHoverOpenTimerRef.current !== null) {
          clearTimeout(wikiHoverOpenTimerRef.current);
          wikiHoverOpenTimerRef.current = null;
        }
        if (wikiHoverCloseTimerRef.current !== null) {
          clearTimeout(wikiHoverCloseTimerRef.current);
          wikiHoverCloseTimerRef.current = null;
        }
      };
      const onWikiMouseOver = (event: MouseEvent) => {
        const el = (event.target as HTMLElement | null)?.closest(
          '.cm-md-wikilink'
        ) as HTMLElement | null;
        if (!el) return;
        const target = el.getAttribute('data-wiki-target');
        if (!target) return;
        if (wikiHoverCloseTimerRef.current !== null) {
          clearTimeout(wikiHoverCloseTimerRef.current);
          wikiHoverCloseTimerRef.current = null;
        }
        if (wikiHoverOpenTimerRef.current !== null) {
          clearTimeout(wikiHoverOpenTimerRef.current);
        }
        wikiHoverOpenTimerRef.current = setTimeout(() => {
          wikiHoverOpenTimerRef.current = null;
          if (!el.isConnected) return;
          setWikiHover({ anchorEl: el, target });
        }, 220);
      };
      const onWikiMouseOut = (event: MouseEvent) => {
        const el = (event.target as HTMLElement | null)?.closest('.cm-md-wikilink');
        if (!el) return;
        const related = event.relatedTarget as HTMLElement | null;
        if (related && el.contains(related)) return;
        if (wikiHoverOpenTimerRef.current !== null) {
          clearTimeout(wikiHoverOpenTimerRef.current);
          wikiHoverOpenTimerRef.current = null;
        }
        wikiHoverCloseTimerRef.current = setTimeout(() => {
          wikiHoverCloseTimerRef.current = null;
          setWikiHover(null);
        }, 190);
      };

      const onVisibilityHide = () => {
        if (document.visibilityState === 'hidden') {
          onBeforeUnload();
        }
      };

      view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
      view.scrollDOM.addEventListener('wheel', onUserInteract, { passive: true });
      view.scrollDOM.addEventListener('touchstart', onUserInteract, { passive: true });
      view.dom.addEventListener('pointerdown', onUserInteract, { passive: true });
      view.dom.addEventListener('keydown', onUserInteract, { passive: true });
      view.dom.addEventListener('mouseover', onWikiMouseOver);
      view.dom.addEventListener('mouseout', onWikiMouseOut);
      view.dom.addEventListener('typomark:ol-marker-click', onOlMarkerClick);
      view.dom.addEventListener('typomark:image-lightbox', onImageLightbox);
      view.dom.addEventListener(PPTX_FULLSCREEN_EVENT, onPptxFullscreen);
      view.dom.addEventListener(PDF_FULLSCREEN_EVENT, onPdfFullscreen);
      view.dom.addEventListener(OFFICE_EDIT_EVENT, onOfficeEdit);
      view.dom.addEventListener('typomark:whiteboard-open', onWhiteboardOpen);
      window.addEventListener('beforeunload', onBeforeUnload, { capture: true });
      window.addEventListener('pagehide', onBeforeUnload, { capture: true });
      window.addEventListener('blur', onBeforeUnload, { capture: true });
      document.addEventListener('visibilitychange', onVisibilityHide, { capture: true });
      if (typeof document !== 'undefined' && document.fonts) {
        void document.fonts.ready.then(onFontsLoaded);
        document.fonts.addEventListener('loadingdone', onFontsLoaded);
      }

      // Restore exact scroll viewport + active line + auto-focus immediately after layout settles
      userInteractedDocRef.current = false;
      const restoreRaf1 = requestAnimationFrame(() => {
        syncReadingProgress();
        const lineNum = view.state.doc.lineAt(view.state.selection.main.head).number;
        callbacksRef.current.onActiveLineChange(lineNum);
        if (savedInitial) {
          startViewportRestore(view, docId, savedInitial, true);
        } else if (shouldAutoFocusEditor()) {
          view.contentDOM.focus({ preventScroll: true });
        }
      });

      return () => {
        cancelAnimationFrame(restoreRaf1);
        cancelViewportRestore();
        clearWikiTimers();
        if (scrollSpyRaf !== null) cancelAnimationFrame(scrollSpyRaf);
        if (saveCursorTimer !== null) clearTimeout(saveCursorTimer);
        persistCurrentCursorNow(view, currentDocIdRef.current);
        view.scrollDOM.removeEventListener('scroll', onScroll);
        view.scrollDOM.removeEventListener('wheel', onUserInteract);
        view.scrollDOM.removeEventListener('touchstart', onUserInteract);
        view.dom.removeEventListener('pointerdown', onUserInteract);
        view.dom.removeEventListener('keydown', onUserInteract);
        view.dom.removeEventListener('mouseover', onWikiMouseOver);
        view.dom.removeEventListener('mouseout', onWikiMouseOut);
        view.dom.removeEventListener('typomark:ol-marker-click', onOlMarkerClick);
        view.dom.removeEventListener('typomark:image-lightbox', onImageLightbox);
        view.dom.removeEventListener(PPTX_FULLSCREEN_EVENT, onPptxFullscreen);
        view.dom.removeEventListener(PDF_FULLSCREEN_EVENT, onPdfFullscreen);
        view.dom.removeEventListener(OFFICE_EDIT_EVENT, onOfficeEdit);
        view.dom.removeEventListener('typomark:whiteboard-open', onWhiteboardOpen);
        window.removeEventListener('beforeunload', onBeforeUnload, { capture: true });
        window.removeEventListener('pagehide', onBeforeUnload, { capture: true });
        window.removeEventListener('blur', onBeforeUnload, { capture: true });
        document.removeEventListener('visibilitychange', onVisibilityHide, { capture: true });
        if (typeof document !== 'undefined' && document.fonts) {
          document.fonts.removeEventListener('loadingdone', onFontsLoaded);
        }
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Handle active document switch (persist outgoing cursor & restore incoming cursor + focus!)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (currentDocIdRef.current !== docId) {
        // Save outgoing doc's cursor & scrollTop ONLY if the user actually interacted with it
        const prevDocId = currentDocIdRef.current;
        if (prevDocId && userInteractedDocRef.current && !isRestoringViewportRef.current) {
          const prevVp = computeViewportSnapshot(view);
          saveCursorToStorage(prevDocId, prevVp);
          callbacksRef.current.onViewportChange?.(prevDocId, prevVp);
        }

        cancelViewportRestore();
        userInteractedDocRef.current = false;
        currentDocIdRef.current = docId;
        lastEmittedContentRef.current = content;
        if (readingProgressBarRef.current) {
          readingProgressBarRef.current.style.opacity = '0';
          readingProgressBarRef.current.style.transform = 'scaleX(0)';
        }
        const currentText = view.state.doc.toString();

        const saved = resolveBestSavedViewport(docId);
        const fallbackStart = computeBodyStartOffset(content);
        const nextAnchor = saved
          ? Math.max(0, Math.min(saved.anchor, content.length))
          : fallbackStart;
        const nextHead = saved
          ? Math.max(0, Math.min(saved.head, content.length))
          : fallbackStart;

        isRestoringViewportRef.current = true;
        if (currentText !== content) {
          view.dispatch({
            changes: { from: 0, to: currentText.length, insert: content },
            selection: { anchor: nextAnchor, head: nextHead },
          });
        } else {
          view.dispatch({
            selection: { anchor: nextAnchor, head: nextHead },
          });
        }

        const lineNum = view.state.doc.lineAt(nextHead).number;
        callbacksRef.current.onActiveLineChange(lineNum);

        if (saved && (saved.scrollTop > 0 || (saved.topLine ?? 1) > 1 || saved.head > fallbackStart)) {
          startViewportRestore(view, docId, saved, true);
        } else {
          view.scrollDOM.scrollTop = 0;
          isRestoringViewportRef.current = false;
          requestAnimationFrame(() => {
            if (viewRef.current === view && shouldAutoFocusEditor()) {
              view.contentDOM.focus({ preventScroll: true });
            }
          });
        }
      }
    }, [docId, content, cancelViewportRestore, computeViewportSnapshot, resolveBestSavedViewport, startViewportRestore]);

    // When cloud workbench viewports hydrate in a new browser after mount, snap to saved scroll & cursor
    useEffect(() => {
      if (viewportHydratedSeq === 0) return;
      const view = viewRef.current;
      if (!view || !docId || userInteractedDocRef.current) return;
      const saved = resolveBestSavedViewport(docId);
      if (!saved) return;
      const maxLen = view.state.doc.length;
      const nextAnchor = Math.max(0, Math.min(saved.anchor, maxLen));
      const nextHead = Math.max(0, Math.min(saved.head, maxLen));
      const curSel = view.state.selection.main;
      isRestoringViewportRef.current = true;
      if (curSel.anchor !== nextAnchor || curSel.head !== nextHead) {
        view.dispatch({ selection: { anchor: nextAnchor, head: nextHead } });
      }
      const lineNum = view.state.doc.lineAt(nextHead).number;
      callbacksRef.current.onActiveLineChange(lineNum);
      startViewportRestore(view, docId, saved, false);
    }, [viewportHydratedSeq, docId, resolveBestSavedViewport, startViewportRestore]);

    // Sync active Note highlight inside CodeMirror cleanly
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: setActiveNoteIdEffect.of(activeNoteId),
      });
    }, [activeNoteId]);

    // Handle real-time remote SSE update, programmatic note/frontmatter update, or revision restore
    // Uses minimal diff hunks so note edits NEVER rebuild the CodeMirror DOM or jump/flicker scroll!
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      if (content === lastEmittedContentRef.current) return;

      const currentText = view.state.doc.toString();
      if (currentText === content) {
        lastEmittedContentRef.current = content;
        return;
      }

      const changes = computeMinimalTextChanges(currentText, content);
      if (changes.length === 0) {
        lastEmittedContentRef.current = content;
        return;
      }

      const prevSel = view.state.selection.main;
      const prevScrollTop = view.scrollDOM.scrollTop;
      lastEmittedContentRef.current = content;
      const needsSelectionClamp =
        prevSel.anchor > content.length || prevSel.head > content.length;

      view.dispatch({
        changes,
        ...(needsSelectionClamp
          ? {
              selection: {
                anchor: Math.max(0, Math.min(prevSel.anchor, content.length)),
                head: Math.max(0, Math.min(prevSel.head, content.length)),
              },
            }
          : {}),
      });

      if (Math.abs(view.scrollDOM.scrollTop - prevScrollTop) > 1) {
        view.scrollDOM.scrollTop = prevScrollTop;
      }
      recomputeMarginLayout();
      requestAnimationFrame(() => {
        if (viewRef.current === view) {
          if (Math.abs(view.scrollDOM.scrollTop - prevScrollTop) > 1) {
            view.scrollDOM.scrollTop = prevScrollTop;
          }
          syncMarginScrollTransform();
        }
      });
    }, [remoteUpdateSeq, content, recomputeMarginLayout, syncMarginScrollTransform]);

    // Live reconfigure compartments when settings change (preserves cursor & undo!)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const comp = compartmentsRef.current;
      view.dispatch({
        effects: [
          comp.livePreview.reconfigure(buildLivePreviewExtension(settings.sourceMode)),
          comp.sourceGutter.reconfigure(settings.sourceMode ? lineNumbers() : []),
        ],
      });
    }, [
      settings.sourceMode,
      settings.theme,
      settings.showLineNumbersInCode,
      settings.paragraphFirstLineIndent,
      docTitle,
      existingWikiTargets,
    ]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.noteDecorations.reconfigure(
          buildNoteDecorationsExtension(settings.sourceMode)
        ),
      });
    }, [settings.sourceMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.focusMode.reconfigure(
          settings.focusMode ? createFocusModeExtension() : []
        ),
      });
    }, [settings.focusMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.typewriterMode.reconfigure(
          settings.typewriterMode ? createTypewriterExtension() : []
        ),
      });
    }, [settings.typewriterMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.emacsMode.reconfigure(
          buildEmacsExtension(settings.emacsMode)
        ),
      });
    }, [settings.emacsMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.typoraKeymap.reconfigure(
          createTyporaKeymapExtension({
            onAction: (action) => callbacksRef.current.onAction(action),
            autoPair: settings.autoPairMarkdown,
            emacsMode: settings.emacsMode,
          })
        ),
      });
    }, [settings.autoPairMarkdown, settings.emacsMode]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartmentsRef.current.wordWrap.reconfigure(
          settings.wordWrap ? EditorView.lineWrapping : []
        ),
      });
    }, [settings.wordWrap]);

    // Re-measure CodeMirror's HeightMap whenever typography or paper width changes
    // (including right after the 180ms max-width/margin-left transition finishes)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.requestMeasure();
      recomputeMarginLayout();
      const timer = setTimeout(() => {
        if (viewRef.current === view) {
          view.requestMeasure();
          recomputeMarginLayout();
        }
      }, 220);
      return () => clearTimeout(timer);
    }, [
      settings.fontSize,
      settings.lineHeight,
      settings.cjkFont,
      settings.latinFont,
      settings.monoFont,
      settings.paragraphFirstLineIndent,
      settings.maxEditorWidth,
      outlineOpen,
      hasInlineMarginNotes,
      livePptOpen,
      recomputeMarginLayout,
    ]);

    // Expose imperative EditorBridge to App.tsx
    useImperativeHandle(
      ref,
      () => ({
        executeAction(action: EditorActionId, payload?: unknown) {
          const view = viewRef.current;
          if (!view) return;
          executeEditorAction(view, action, payload);
          view.contentDOM.focus({ preventScroll: true });
        },
        jumpToLine(line: number, isDocTitle = false) {
          const view = viewRef.current;
          if (!view) return;
          setScrollSpyLine(null);
          const bodyStart = isDocTitle
            ? computeBodyStartOffset(view.state.doc.toString())
            : undefined;
          scrollEditorToLine(view, line, {
            topOffset: 28,
            isDocTitle,
            docTitleCaretPos: bodyStart,
          });
        },
        focusEditor() {
          viewRef.current?.focus();
        },
        blurEditor() {
          viewRef.current?.contentDOM.blur();
        },
        uploadImageFile(file: File) {
          const view = viewRef.current;
          if (!view) return;
          void insertUploadedMedia(view, file);
        },
        insertText(text: string) {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection.main;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
          });
          view.focus();
        },
        insertTable(rows: number, cols: number) {
          const view = viewRef.current;
          if (!view) return;
          insertMarkdownTable(view, rows, cols);
          view.focus();
        },
        updateMinibuffer(value: string) {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.updateQuery(view, value);
        },
        submitMinibuffer(value: string) {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.submit(view, value);
        },
        cancelMinibuffer() {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.cancel(view);
          view.focus();
        },
        isearchNext() {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.isearchNext(view);
        },
        isearchPrev() {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.isearchPrev(view);
        },
        confirmQueryReplace(action: 'yes' | 'no' | 'all' | 'quit') {
          const view = viewRef.current;
          if (!view) return;
          emacsMinibufferController.confirmReplace(view, action);
        },
        getSelectedText() {
          const view = viewRef.current;
          if (!view) return '';
          const { from, to } = view.state.selection.main;
          return view.state.sliceDoc(from, to);
        },
        getSelectionRange() {
          const view = viewRef.current;
          if (!view) return { from: 0, to: 0, text: '' };
          const { from, to } = view.state.selection.main;
          return { from, to, text: view.state.sliceDoc(from, to) };
        },
        selectRangeAndScroll(from: number, to: number) {
          const view = viewRef.current;
          if (!view) return;
          scrollEditorToRange(view, from, to, { align: 'center' });
        },
        setOrderedListStart(lineNumber: number, newStart: number) {
          const view = viewRef.current;
          if (!view) return;
          setOrderedListStartNumber(view, lineNumber, newStart);
          view.contentDOM.focus({ preventScroll: true });
        },
        async performClipboard(op: 'copy' | 'cut' | 'paste') {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection.main;
          if (op === 'copy') {
            const text = view.state.sliceDoc(from, to);
            if (text) await navigator.clipboard?.writeText(text).catch(() => {});
            view.focus();
            return;
          }
          if (op === 'cut') {
            const text = view.state.sliceDoc(from, to);
            if (text) {
              await navigator.clipboard?.writeText(text).catch(() => {});
              view.dispatch({
                changes: { from, to, insert: '' },
                selection: { anchor: from },
              });
            }
            view.focus();
            return;
          }
          if (op === 'paste') {
            try {
              const text = await navigator.clipboard?.readText();
              if (typeof text === 'string' && text.length > 0) {
                if (from !== to) {
                  const selectedText = view.state.sliceDoc(from, to);
                  const wrapped = buildPasteUrlLink(selectedText, text);
                  if (wrapped) {
                    view.dispatch({
                      changes: { from, to, insert: wrapped },
                      selection: { anchor: from + wrapped.length },
                      scrollIntoView: true,
                    });
                    view.focus();
                    return;
                  }
                }
                const trimmedUrl = text.trim();
                const line = view.state.doc.lineAt(from);
                const shouldOfferUrlMenu =
                  from === to &&
                  !aiMetaRef.current.sourceMode &&
                  isEligibleForPasteUrlMenu(trimmedUrl) &&
                  line.text.trim().length === 0 &&
                  !view.state
                    .field(documentStructureField, false)
                    ?.structure?.protectedLines.has(line.number);
                const insertStr = shouldOfferUrlMenu ? trimmedUrl : text;
                const insertTo = from + insertStr.length;
                view.dispatch({
                  changes: { from, to, insert: insertStr },
                  selection: { anchor: insertTo },
                  scrollIntoView: true,
                });
                if (shouldOfferUrlMenu) {
                  requestAnimationFrame(() => {
                    if (viewRef.current !== view) return;
                    const coords = view.coordsAtPos(from) ?? view.coordsAtPos(insertTo);
                    if (!coords) return;
                    pasteUrlKeyboardNavRef.current = false;
                    setPasteUrlSelectedIdx(0);
                    setPasteUrlState({
                      url: trimmedUrl,
                      from,
                      to: insertTo,
                      rect: {
                        left: coords.left,
                        right: coords.right,
                        top: coords.top,
                        bottom: coords.bottom,
                      },
                    });
                  });
                }
              }
            } catch {
              // Clipboard read permission denied in some browsers
            }
            view.focus();
          }
        },
      }),
      []
    );

    const handleEditorMouseMove = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (
          isMobile ||
          isTouchPointer ||
          isSelectingPointerRef.current ||
          settings.sourceMode ||
          e.buttons !== 0
        ) {
          return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest('.typomark-slide-flag-overlay')) {
          return;
        }
        if (
          target?.closest(
            '.typomark-selection-bubble, .typomark-margin-note, .typomark-ol-popover, .typomark-outline-rail, .typomark-standby-clock'
          )
        ) {
          setHoverSlideBreak(null);
          setFlagHovered(false);
          return;
        }

        const view = viewRef.current;
        const outer = outerHostRef.current;
        if (!view || !outer) return;

        const contentRect = view.contentDOM.getBoundingClientRect();
        const outerRect = outer.getBoundingClientRect();
        if (
          e.clientY < contentRect.top ||
          e.clientY > contentRect.bottom ||
          e.clientX < contentRect.left - 24 ||
          e.clientX > contentRect.right + 48
        ) {
          setHoverSlideBreak(null);
          return;
        }

        const probeX = Math.min(
          contentRect.right - 12,
          Math.max(contentRect.left + 16, e.clientX)
        );
        const pos = view.posAtCoords({ x: probeX, y: e.clientY });
        if (pos === null) {
          setHoverSlideBreak(null);
          return;
        }

        const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
        const line = view.state.doc.lineAt(clamped);
        const cached = view.state.field(documentStructureField, false);
        const docText = cached ? cached.docText : view.state.doc.toString();
        const status = getSlideBreakLineStatus(
          docText,
          line.number,
          cached?.structure ?? undefined
        );
        if (!status.allowed) {
          setHoverSlideBreak(null);
          return;
        }

        let block;
        try {
          block = view.lineBlockAt(line.from);
        } catch {
          return;
        }

        const anchorDocY = status.isExistingBreak
          ? (block.top + block.bottom) / 2
          : block.bottom;
        const top = Math.round(view.documentTop + anchorDocY - outerRect.top);
        if (top < 8 || top > outerRect.height - 8) {
          setHoverSlideBreak(null);
          return;
        }

        const left = Math.max(12, Math.round(contentRect.left - outerRect.left + 4));
        const right = Math.min(
          Math.round(outerRect.width - 12),
          Math.round(contentRect.right - outerRect.left - 4)
        );
        if (right - left < 80) {
          setHoverSlideBreak(null);
          return;
        }

        setHoverSlideBreak((prev) => {
          if (
            prev &&
            prev.lineNumber === line.number &&
            Math.abs(prev.top - top) <= 1 &&
            prev.left === left &&
            prev.right === right &&
            prev.isExistingBreak === status.isExistingBreak
          ) {
            return prev;
          }
          return {
            lineNumber: line.number,
            top,
            left,
            right,
            isExistingBreak: status.isExistingBreak,
          };
        });
      },
      [isMobile, isTouchPointer, settings.sourceMode]
    );

    const handleTriggerHoverSlideBreak = useCallback(() => {
      const view = viewRef.current;
      if (!view || !hoverSlideBreak) return;
      const savedScrollTop = view.scrollDOM.scrollTop;
      if (hoverSlideBreak.isExistingBreak) {
        removeSlideBreakAtLine(view, hoverSlideBreak.lineNumber);
      } else {
        insertSlideBreakAfterLine(view, hoverSlideBreak.lineNumber);
      }
      setHoverSlideBreak(null);
      setFlagHovered(false);
      requestAnimationFrame(() => {
        if (viewRef.current === view) {
          view.scrollDOM.scrollTop = savedScrollTop;
          view.contentDOM.focus({ preventScroll: true });
        }
      });
    }, [hoverSlideBreak]);

    return (
      <div
        ref={outerHostRef}
        data-zen-mode={zenMode ? 'true' : undefined}
        className={`typora-editor-host flex-1 min-w-0 min-h-0 overflow-clip relative ${
          hasInlineMarginNotes ? 'has-margin-notes' : ''
        } ${hasInlineLeftOutline ? 'has-left-outline' : ''} ${
          settings.paragraphFirstLineIndent && !settings.sourceMode
            ? 'cm-paragraph-indent'
            : ''
        } ${livePptOpen && !settings.sourceMode ? 'cm-ppt-split-active' : ''}`}
        style={
          {
            '--editor-font-size': `${settings.fontSize}px`,
            '--editor-max-width': `${settings.maxEditorWidth}px`,
            backgroundColor: 'var(--bg-color)',
          } as React.CSSProperties
        }
        onMouseMove={handleEditorMouseMove}
        onMouseLeave={() => {
          setHoverSlideBreak(null);
          setFlagHovered(false);
        }}
        onMouseDown={(e) => {
          if (e.detail >= 2 && !lastPointerTouchRef.current && !isMobile) {
            pointerPressMetaRef.current.isMultiClick = true;
          }
        }}
        onPointerDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (
            target?.closest(
              '.typomark-selection-bubble, .typomark-margin-note, .typomark-slide-flag-overlay, .typomark-doc-outline-rail, .typomark-doc-outline-popover, .typomark-standby-clock, .typomark-paste-url-popover, .cm-md-linkcard-widget'
            )
          ) {
            return;
          }
          const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
          lastPointerTouchRef.current = touch;
          setIsTouchPointer(touch || isMobile);
          isSelectingPointerRef.current = true;
          awaitingMultiClickMouseMoveRef.current = null;
          pointerPressMetaRef.current = {
            isMultiClick: false,
            downX: e.clientX,
            downY: e.clientY,
            movedDuringPress: false,
          };
          clearSelectionBubbleTimer();
          setSelectionBubble(null);
        }}
        onDragEnter={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return;
          dragDepthRef.current += 1;
          setIsDraggingFiles(true);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer?.types?.includes('Files')) return;
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) {
            setIsDraggingFiles(false);
          }
        }}
        onDrop={() => {
          dragDepthRef.current = 0;
          setIsDraggingFiles(false);
        }}
        onContextMenu={(e) => {
          if (e.shiftKey || !onEditorContextMenu) return;
          e.preventDefault();
          e.stopPropagation();
          setOlMarkerPopover(null);
          const view = viewRef.current;
          if (!view) {
            onEditorContextMenu(e, { from: 0, to: 0, text: '', orderedListInfo: null });
            return;
          }
          const { from, to } = view.state.selection.main;
          const clickedPos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const inspectPos =
            clickedPos !== null
              ? Math.max(0, Math.min(clickedPos, view.state.doc.length))
              : from;
          const inspectLine = view.state.doc.lineAt(inspectPos).number;
          const orderedListInfo = getOrderedListRunInfo(view.state.doc, inspectLine);
          onEditorContextMenu(e, {
            from,
            to,
            text: view.state.sliceDoc(from, to),
            orderedListInfo,
          });
        }}
      >
        {/* Ultra-thin 120fps reading progress hairline (direct DOM transform, zero re-renders) */}
        <div
          ref={readingProgressBarRef}
          aria-hidden="true"
          className="typora-reading-progress"
        />
        <div ref={hostRef} className="w-full h-full" />
        {!zenMode && onJumpToHeading && onToggleOutline ? (
          <DocumentOutlineRail
            open={outlineOpen}
            mode={leftRailMode}
            outline={outline}
            unknownItems={unknownItems}
            activeUnknownId={activeNoteId}
            activeLine={activeLine}
            scrollSpyLine={scrollSpyLine}
            inlineMode={canDockInlineOutline}
            bottomReservePx={showBottomLeftClock ? clockReserveHeight + 16 : 16}
            isMobile={isMobile}
            allDocuments={allDocuments}
            onOpenWikiLink={onOpenWikiLink}
            onJumpToHeading={onJumpToHeading}
            onJumpToUnknown={onJumpToUnknown}
            onOpenUnknownConcept={onOpenUnknownConcept}
            existingWikiTargets={existingWikiTargets}
            onToggleUnknownResolved={onToggleUnknownResolved}
            onDeleteUnknown={onDeleteUnknown}
            onClose={onToggleOutline}
          />
        ) : null}
        {showBottomLeftClock ? (
          <StandByClockWidget
            onVisibilityHeightChange={setClockReserveHeight}
          />
        ) : null}
        {hasInlineMarginNotes && onSelectNote && onUpdateNote && onDeleteNote ? (
          <MarginNotesLayer
            notes={notes}
            anchorYMap={marginLayout.anchorYMap}
            anchorFromMap={marginLayout.anchorFromMap}
            activeNoteId={activeNoteId}
            railLeft={marginLayout.railLeft}
            railWidth={marginLayout.railWidth}
            getScrollTop={getEditorScrollTop}
            trackRef={marginTrackRef}
            onSelectNote={onSelectNote}
            onUpdateNote={onUpdateNote}
            onDeleteNote={onDeleteNote}
            onWheelForward={(deltaY) => {
              viewRef.current?.scrollDOM.scrollBy({ top: deltaY });
            }}
          />
        ) : null}
        <SelectionBubbleToolbar
          visible={Boolean(selectionBubble) && !contextMenuOpen}
          selection={selectionBubble}
          isTouchMobile={isMobile || isTouchPointer}
          isKeyboardOpen={isKeyboardOpen}
          onAction={(action) => {
            callbacksRef.current.onAction(action);
            scheduleMeasureSelectionBubble(80);
          }}
          onAddNote={onAddNote}
          onAddUnknown={onAddUnknown}
          onCreateSubpage={onCreateSubpage}
          onClipboard={(op) => {
            const view = viewRef.current;
            if (!view) return;
            const { from, to } = view.state.selection.main;
            const text = view.state.sliceDoc(from, to);
            if (!text) return;
            const copyFallback = () => {
              try {
                document.execCommand('copy');
              } catch {
                // Ignore
              }
            };
            if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(text).catch(copyFallback);
            } else {
              copyFallback();
            }
            if (op === 'cut') {
              view.dispatch({
                changes: { from, to, insert: '' },
                selection: { anchor: from },
              });
              setSelectionBubble(null);
            }
          }}
          onDismiss={() => setSelectionBubble(null)}
        />
        <OrderedListMarkerPopover
          popover={olMarkerPopover}
          onClose={() => setOlMarkerPopover(null)}
          onSetStartNumber={(lineNumber, newStart) => {
            const view = viewRef.current;
            if (!view) return;
            setOrderedListStartNumber(view, lineNumber, newStart);
            view.contentDOM.focus({ preventScroll: true });
          }}
        />
        <SlashCommandMenu
          open={Boolean(slashState) && !contextMenuOpen}
          anchorRect={slashState?.rect ?? null}
          query={slashState?.query ?? ''}
          items={slashItems}
          selectedIndex={slashSelectedIdx}
          onSelectIndex={setSlashSelectedIdx}
          onExecute={executeSlashCommand}
          onDismiss={() => setSlashState(null)}
        />
        <PasteUrlPopover
          open={Boolean(pasteUrlState) && !contextMenuOpen}
          url={pasteUrlState?.url ?? ''}
          anchorRect={pasteUrlState?.rect ?? null}
          selectedIndex={pasteUrlSelectedIdx}
          onSelectIndex={setPasteUrlSelectedIdx}
          onChooseMode={applyPasteUrlMode}
          onDismiss={() => {
            setPasteUrlState(null);
            pasteUrlKeyboardNavRef.current = false;
          }}
        />
        <input
          ref={slashUploadInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && viewRef.current) {
              void insertUploadedMedia(viewRef.current, file);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={slashPptxInputRef}
          type="file"
          accept=".pptx,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && viewRef.current) {
              void insertUploadedMedia(viewRef.current, file);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={slashWordInputRef}
          type="file"
          accept=".docx,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && viewRef.current) {
              void insertUploadedMedia(viewRef.current, file);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={slashExcelInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && viewRef.current) {
              void insertUploadedMedia(viewRef.current, file);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={slashPdfInputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && viewRef.current) {
              void insertUploadedMedia(viewRef.current, file);
            }
            e.target.value = '';
          }}
        />
        {wikiHover && !isMobile ? (
          <WikiLinkPopover
            anchorEl={wikiHover.anchorEl}
            target={wikiHover.target}
            resolvedDoc={resolveSubpageByTarget(allDocuments, wikiHover.target)}
            theme={settings.theme}
            onOpenInDrawer={(target) => {
              setWikiHover(null);
              callbacksRef.current.onOpenWikiLink?.(target);
            }}
            onOpenFull={
              onOpenWikiLinkFull
                ? (targetDocId) => {
                    setWikiHover(null);
                    onOpenWikiLinkFull(targetDocId);
                  }
                : undefined
            }
            onMouseEnter={() => {
              if (wikiHoverCloseTimerRef.current !== null) {
                clearTimeout(wikiHoverCloseTimerRef.current);
                wikiHoverCloseTimerRef.current = null;
              }
            }}
            onMouseLeave={() => {
              wikiHoverCloseTimerRef.current = setTimeout(() => {
                wikiHoverCloseTimerRef.current = null;
                setWikiHover(null);
              }, 160);
            }}
          />
        ) : null}
        {lightboxImage ? (
          <Suspense fallback={null}>
            <ImageLightbox
              image={lightboxImage}
              onClose={() => setLightboxImage(null)}
              onEditSource={(from) => {
                const view = viewRef.current;
                if (!view) return;
                const safePos = Math.max(0, Math.min(from, view.state.doc.length));
                view.dispatch({
                  selection: { anchor: safePos },
                  scrollIntoView: true,
                });
                view.contentDOM.focus({ preventScroll: true });
              }}
            />
          </Suspense>
        ) : null}
        {fullscreenPptx ? (
          <Suspense fallback={null}>
            <PptxFullscreenModal
              deck={fullscreenPptx}
              onClose={() => setFullscreenPptx(null)}
            />
          </Suspense>
        ) : null}
        {fullscreenPdf ? (
          <Suspense fallback={null}>
            <PdfFullscreenModal
              pdf={fullscreenPdf}
              onClose={() => setFullscreenPdf(null)}
            />
          </Suspense>
        ) : null}
        {officeEditRequest ? (
          <Suspense fallback={null}>
            <OfficeStudioModal
              request={officeEditRequest}
              isDark={settings.theme === 'night'}
              locale={locale}
              fallbackUpload={
                callbacksRef.current.onUploadImage
                  ? async (blob, name) => {
                      const r = await callbacksRef.current.onUploadImage!(blob, name);
                      return typeof r === 'string' ? r : r.url;
                    }
                  : undefined
              }
              onSaved={handleOfficeSaved}
              onClose={() => setOfficeEditRequest(null)}
            />
          </Suspense>
        ) : null}
        {/* Hover Between-Lines Right-Edge PPT Slide-Break Flag Indicator */}
        {!zenMode && hoverSlideBreak && !settings.sourceMode && !isMobile && !isSubpageEditor ? (
          <div
            className="typomark-slide-flag-overlay pointer-events-none absolute z-20 flex items-center"
            style={{
              top: `${hoverSlideBreak.top}px`,
              left: `${hoverSlideBreak.left}px`,
              width: `${hoverSlideBreak.right - hoverSlideBreak.left}px`,
              transform: 'translateY(-50%)',
            }}
          >
            {/* Subtle dashed split guide across the gap — appears when directly hovering the flag */}
            <div
              className="flex-1 transition-opacity duration-150"
              style={{
                height: 0,
                borderTop: `1px dashed ${
                  hoverSlideBreak.isExistingBreak ? '#ef4444' : '#e11d48'
                }`,
                opacity: flagHovered ? 0.62 : 0,
              }}
            />
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseEnter={() => setFlagHovered(true)}
              onMouseLeave={() => setFlagHovered(false)}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleTriggerHoverSlideBreak();
              }}
              aria-label={
                hoverSlideBreak.isExistingBreak
                  ? locale === 'zh-CN'
                    ? '移除此处 PPT 分页'
                    : locale === 'ja'
                      ? 'この改ページを削除'
                      : 'Remove slide break'
                  : locale === 'zh-CN'
                    ? '从此处插入 PPT 新页 (---)'
                    : locale === 'ja'
                      ? 'ここにスライド改ページを挿入 (---)'
                      : 'Insert PPT slide break here (---)'
              }
              title={
                hoverSlideBreak.isExistingBreak
                  ? locale === 'zh-CN'
                    ? '点击移除此处分页'
                    : 'Remove slide break'
                  : locale === 'zh-CN'
                    ? '点击从两行之间插一页 PPT (---)'
                    : 'Insert PPT slide break here (---)'
              }
              className="pointer-events-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10.5px] font-medium transition-all duration-150 cursor-pointer shrink-0"
              style={{
                backgroundColor: flagHovered
                  ? hoverSlideBreak.isExistingBreak
                    ? '#ef4444'
                    : '#e11d48'
                  : 'var(--bg-color)',
                borderColor: flagHovered
                  ? hoverSlideBreak.isExistingBreak
                    ? '#ef4444'
                    : '#e11d48'
                  : hoverSlideBreak.isExistingBreak
                    ? 'rgba(239, 68, 68, 0.55)'
                    : 'var(--border-color)',
                color: flagHovered
                  ? '#ffffff'
                  : hoverSlideBreak.isExistingBreak
                    ? '#ef4444'
                    : '#e11d48',
                opacity: flagHovered
                  ? 1
                  : hoverSlideBreak.isExistingBreak
                    ? 0.88
                    : livePptOpen
                      ? 0.72
                      : 0.42,
                boxShadow: flagHovered
                  ? '0 2px 8px rgba(225, 29, 72, 0.28)'
                  : '0 1px 3px rgba(0, 0, 0, 0.06)',
              }}
            >
              <Flag
                className="w-3 h-3 shrink-0"
                weight={flagHovered || hoverSlideBreak.isExistingBreak ? 'fill' : 'duotone'}
              />
              {flagHovered ? (
                <span className="leading-none pr-0.5">
                  {hoverSlideBreak.isExistingBreak
                    ? locale === 'zh-CN'
                      ? '移除分页'
                      : locale === 'ja'
                        ? '改ページ削除'
                        : 'Remove break'
                    : locale === 'zh-CN'
                      ? '在此插一页'
                      : locale === 'ja'
                        ? 'ここで改ページ'
                        : 'New slide'}
                </span>
              ) : null}
            </button>
          </div>
        ) : null}
        <AiSteeringFloatingBar
          state={aiGhostUi}
          coords={aiAnchorCoords}
          tabYieldsToIndent={aiTabYieldsToIndent}
          onSelectCandidate={(idx) => {
            const v = viewRef.current;
            if (!v) return;
            v.dispatch({ effects: selectAiCandidateEffect.of(idx) });
          }}
          onAcceptActive={() => {
            const v = viewRef.current;
            if (!v) return;
            if (acceptActiveAiCandidate(v)) {
              if (aiAbortRef.current) {
                aiAbortRef.current.abort();
                aiAbortRef.current = null;
              }
              setAiGhostUi(INITIAL_AI_GHOST_STATE);
              setAiAnchorCoords(null);
              v.focus();
            }
          }}
          onOpenSteering={() => openAiSteeringAtCursor()}
          onSubmitSteering={(instruction) => {
            const v = viewRef.current;
            if (!v) return;
            const cur = v.state.field(aiGhostStateField, false) ?? INITIAL_AI_GHOST_STATE;
            const activeCand = cur.candidates[cur.activeIndex];
            requestAiCompletion(v, {
              anchorPos: cur.candidates.length > 0 ? cur.anchorPos : v.state.selection.main.head,
              instruction,
              steeringOpen: true,
              previousCandidate: activeCand?.text,
              instructionHistory: cur.instructionHistory,
            });
          }}
          onDismiss={() => {
            dismissAiGhost();
            viewRef.current?.focus();
          }}
          onOpenSourceDoc={(sourceDocId) => {
            onOpenWikiLinkFull?.(sourceDocId);
          }}
        />
        {isDraggingFiles ? (
          <div
            className="pointer-events-none absolute inset-3 z-30 rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-opacity"
            style={{
              borderColor: 'var(--accent-color)',
              backgroundColor: 'color-mix(in srgb, var(--panel-bg-color) 86%, transparent)',
              backdropFilter: 'blur(3px)',
            }}
          >
            <CloudArrowUp
              size={36}
              weight="duotone"
              style={{ color: 'var(--accent-color)' }}
            />
            <div
              className="text-[14px] font-semibold"
              style={{ color: 'var(--heading-color)' }}
            >
              {dropOverlayCopy.title}
            </div>
            <div
              className="text-[12px]"
              style={{ color: 'var(--muted-text-color)' }}
            >
              {dropOverlayCopy.subtitle}
            </div>
          </div>
        ) : null}
      </div>
    );
  }
);
