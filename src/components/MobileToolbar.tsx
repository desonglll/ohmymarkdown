import React, { useRef } from 'react';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  CaretDown,
  CheckSquare,
  Code,
  FileCode,
  Highlighter,
  ImageSquare,
  LinkSimple,
  ListBullets,
  ListNumbers,
  MagicWand,
  Quotes,
  Sigma,
  Table,
  TextB,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextIndent,
  TextItalic,
  TextOutdent,
  TextStrikethrough,
  TextUnderline,
} from '@phosphor-icons/react';
import type { EditorActionId } from '../types';
import { useI18n } from '../i18n';

export interface MobileToolbarProps {
  visible: boolean;
  isKeyboardOpen: boolean;
  onAction: (action: EditorActionId) => void;
  onUploadImageFile: (file: File) => void;
  onDismissKeyboard: () => void;
}

interface ToolbarItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  action?: EditorActionId;
  isImageUpload?: boolean;
  dividerAfter?: boolean;
}

/**
 * Native-grade mobile Markdown formatting accessory bar docked directly above
 * the iOS/Android software keyboard (or above the home indicator safe area).
 * Uses `onPointerDown` preventDefault so tapping any tool NEVER blurs the editor
 * or dismisses the keyboard.
 */
export const MobileToolbar: React.FC<MobileToolbarProps> = ({
  visible,
  isKeyboardOpen,
  onAction,
  onUploadImageFile,
  onDismissKeyboard,
}) => {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!visible) return null;

  const items: ToolbarItem[] = [
    { id: 'undo', label: t('menu.undo'), icon: <ArrowUUpLeft className="w-[18px] h-[18px]" weight="regular" />, action: 'edit.undo' },
    { id: 'redo', label: t('menu.redo'), icon: <ArrowUUpRight className="w-[18px] h-[18px]" weight="regular" />, action: 'edit.redo', dividerAfter: true },

    { id: 'h1', label: 'H1', icon: <TextHOne className="w-[18px] h-[18px]" weight="regular" />, action: 'block.h1' },
    { id: 'h2', label: 'H2', icon: <TextHTwo className="w-[18px] h-[18px]" weight="regular" />, action: 'block.h2' },
    { id: 'h3', label: 'H3', icon: <TextHThree className="w-[18px] h-[18px]" weight="regular" />, action: 'block.h3', dividerAfter: true },

    { id: 'bold', label: t('menu.bold'), icon: <TextB className="w-[18px] h-[18px]" weight="regular" />, action: 'format.bold' },
    { id: 'italic', label: t('menu.italic'), icon: <TextItalic className="w-[18px] h-[18px]" weight="regular" />, action: 'format.italic' },
    { id: 'underline', label: t('menu.underline'), icon: <TextUnderline className="w-[18px] h-[18px]" weight="regular" />, action: 'format.underline' },
    { id: 'strike', label: t('menu.strikethrough'), icon: <TextStrikethrough className="w-[18px] h-[18px]" weight="regular" />, action: 'format.strike' },
    { id: 'code', label: t('menu.inlineCode'), icon: <Code className="w-[18px] h-[18px]" weight="regular" />, action: 'format.code' },
    { id: 'highlight', label: t('menu.highlight'), icon: <Highlighter className="w-[18px] h-[18px]" weight="regular" />, action: 'format.highlight', dividerAfter: true },

    { id: 'ul', label: t('menu.bulletList'), icon: <ListBullets className="w-[18px] h-[18px]" weight="regular" />, action: 'block.bulletList' },
    { id: 'ol', label: t('menu.orderedList'), icon: <ListNumbers className="w-[18px] h-[18px]" weight="regular" />, action: 'block.orderedList' },
    { id: 'task', label: t('menu.taskList'), icon: <CheckSquare className="w-[18px] h-[18px]" weight="regular" />, action: 'block.taskList' },
    { id: 'outdent', label: t('mobile.outdent'), icon: <TextOutdent className="w-[18px] h-[18px]" weight="regular" />, action: 'edit.outdent' },
    { id: 'indent', label: t('mobile.indent'), icon: <TextIndent className="w-[18px] h-[18px]" weight="regular" />, action: 'edit.indent', dividerAfter: true },

    { id: 'quote', label: t('menu.blockquote'), icon: <Quotes className="w-[18px] h-[18px]" weight="regular" />, action: 'block.quote' },
    { id: 'codeblock', label: t('menu.codeFence'), icon: <FileCode className="w-[18px] h-[18px]" weight="regular" />, action: 'block.codeFence' },
    { id: 'math', label: t('menu.mathBlock'), icon: <Sigma className="w-[18px] h-[18px]" weight="regular" />, action: 'block.mathBlock' },
    { id: 'link', label: t('menu.hyperlink'), icon: <LinkSimple className="w-[18px] h-[18px]" weight="regular" />, action: 'format.link' },
    { id: 'image', label: t('mobile.uploadImage'), icon: <ImageSquare className="w-[18px] h-[18px]" weight="regular" />, isImageUpload: true },
    { id: 'table', label: t('menu.insertTable'), icon: <Table className="w-[18px] h-[18px]" weight="regular" />, action: 'block.table', dividerAfter: true },

    { id: 'format', label: t('menu.formatDocument'), icon: <MagicWand className="w-[18px] h-[18px]" weight="duotone" />, action: 'format.document' },
  ];

  return (
    <div
      className="typomark-mobile-toolbar md:hidden shrink-0 flex items-center border-t select-none z-30"
      style={{
        backgroundColor: 'var(--menu-bg-color)',
        borderColor: 'var(--border-color)',
        paddingBottom: isKeyboardOpen ? '0px' : 'env(safe-area-inset-bottom, 0px)',
      }}
      role="toolbar"
      aria-label="Markdown formatting toolbar"
    >
      {/* Hidden native image picker (camera / photo library -> OSS) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            onUploadImageFile(file);
          }
          e.target.value = '';
        }}
      />

      {/* Horizontally scrollable Markdown tool strip */}
      <div className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto no-scrollbar px-1.5 py-1">
        {items.map((item) => (
          <React.Fragment key={item.id}>
            <button
              type="button"
              onPointerDown={(e) => {
                // Critical: keep editor focused & software keyboard open on iOS/Android
                if (!item.isImageUpload) {
                  e.preventDefault();
                }
              }}
              onClick={() => {
                if (item.isImageUpload) {
                  fileInputRef.current?.click();
                } else if (item.action) {
                  onAction(item.action);
                }
              }}
              title={item.label}
              aria-label={item.label}
              className="shrink-0 w-10 h-9 rounded-lg flex items-center justify-center active:scale-95 transition-transform"
              style={{ color: 'var(--text-color)' }}
            >
              {item.icon}
            </button>
            {item.dividerAfter ? (
              <span
                className="shrink-0 w-px h-5 mx-0.5"
                style={{ backgroundColor: 'var(--subtle-border-color)' }}
                aria-hidden="true"
              />
            ) : null}
          </React.Fragment>
        ))}
      </div>

      {/* Pinned Right: Hide Keyboard button when keyboard is open */}
      {isKeyboardOpen ? (
        <div
          className="shrink-0 pl-1 pr-1.5 py-1 border-l flex items-center"
          style={{ borderColor: 'var(--subtle-border-color)' }}
        >
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={onDismissKeyboard}
            title={t('mobile.hideKeyboard')}
            aria-label={t('mobile.hideKeyboard')}
            className="w-10 h-9 rounded-lg flex items-center justify-center active:scale-95 transition-transform"
            style={{
              backgroundColor: 'var(--hover-bg)',
              color: 'var(--heading-color)',
            }}
          >
            <CaretDown className="w-5 h-5" weight="bold" />
          </button>
        </div>
      ) : null}
    </div>
  );
};
