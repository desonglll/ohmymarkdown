import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { DocxEditor, type DocxEditorRef } from '@eigenpal/docx-editor-react';
import '@eigenpal/docx-editor-react/styles.css';
import zhCN from '@eigenpal/docx-editor-i18n/zh-CN';
import type { Translations } from '@eigenpal/docx-editor-i18n';

export interface OfficeStudioEditorHandle {
  exportBytes: () => Promise<ArrayBuffer | null>;
}

export interface WordEditorStudioProps {
  buffer: ArrayBuffer;
  fileName: string;
  isDark: boolean;
  locale: string;
  onDirtyChange: (dirty: boolean) => void;
  onSaveRequest: (bytes: ArrayBuffer) => Promise<void>;
  onError: (message: string) => void;
}

export const WordEditorStudio = forwardRef<OfficeStudioEditorHandle, WordEditorStudioProps>(
  function WordEditorStudio(
    { buffer, fileName, isDark, locale, onDirtyChange, onSaveRequest, onError },
    ref
  ) {
    const editorRef = useRef<DocxEditorRef>(null);
    const initializedRef = useRef(false);
    const [mode, setMode] = useState<'editing' | 'suggesting' | 'viewing'>('editing');

    // Keep a stable ArrayBuffer copy per mount/buffer prop
    const stableBuffer = useMemo(() => buffer.slice(0), [buffer]);

    useEffect(() => {
      initializedRef.current = false;
      const timer = window.setTimeout(() => {
        initializedRef.current = true;
      }, 450);
      return () => window.clearTimeout(timer);
    }, [stableBuffer]);

    useImperativeHandle(
      ref,
      () => ({
        async exportBytes() {
          if (!editorRef.current) return null;
          return editorRef.current.save();
        },
      }),
      []
    );

    const i18nProp = useMemo<Translations | undefined>(() => {
      if (locale.toLowerCase().startsWith('zh')) {
        return zhCN as unknown as Translations;
      }
      return undefined;
    }, [locale]);

    return (
      <div className="w-full h-full flex flex-col min-h-0 bg-white dark:bg-[#16181d]">
        <DocxEditor
          ref={editorRef}
          documentBuffer={stableBuffer}
          documentName={fileName}
          documentNameEditable={false}
          colorMode={isDark ? 'dark' : 'light'}
          mode={mode}
          onModeChange={setMode}
          i18n={i18nProp}
          showToolbar={true}
          showFileOpen={false}
          showHelpMenu={false}
          showRuler={true}
          showZoomControl={true}
          showOutlineButton={true}
          className="flex-1 min-h-0"
          style={{ height: '100%' }}
          onChange={() => {
            if (initializedRef.current) {
              onDirtyChange(true);
            }
          }}
          onSave={(savedBuffer) => {
            void onSaveRequest(savedBuffer);
          }}
          onError={(err) => {
            onError(err?.message || 'Word 文档解析或渲染失败');
          }}
        />
      </div>
    );
  }
);
