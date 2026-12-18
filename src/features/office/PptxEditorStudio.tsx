import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { mountEditor, type EditorHandle } from '@office-kit/pptx-editor';
import type { OfficeStudioEditorHandle } from './WordEditorStudio';

export interface PptxEditorStudioProps {
  buffer: ArrayBuffer;
  fileName: string;
  locale: string;
  onDirtyChange: (dirty: boolean) => void;
  onSaveRequest: (bytes: ArrayBuffer) => Promise<void>;
  onError: (message: string) => void;
}

export const PptxEditorStudio = forwardRef<OfficeStudioEditorHandle, PptxEditorStudioProps>(
  function PptxEditorStudio(
    { buffer, fileName, locale, onDirtyChange, onSaveRequest, onError },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const handleRef = useRef<EditorHandle | null>(null);
    const onSaveRef = useRef(onSaveRequest);
    onSaveRef.current = onSaveRequest;
    const [loading, setLoading] = useState(true);

    useImperativeHandle(
      ref,
      () => ({
        async exportBytes() {
          const handle = handleRef.current;
          if (!handle) return null;
          const bytes = await handle.snapshot();
          return bytes.slice().buffer;
        },
      }),
      []
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      let cancelled = false;
      setLoading(true);
      host.innerHTML = '';

      const editorLocale = locale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
      const handle = mountEditor(host, {
        source: new Uint8Array(buffer.slice(0)),
        fileName,
        locale: editorLocale,
        compact: true,
        autoSave: false,
        onSave: async (pptxBytes) => {
          await onSaveRef.current(pptxBytes.slice().buffer);
        },
      });
      handleRef.current = handle;

      const offDirty = handle.on('dirtychange', ({ dirty }) => {
        if (!cancelled) onDirtyChange(dirty);
      });

      handle.ready
        .then(() => {
          if (cancelled) return;
          // When rendering slides in pure SVG text mode, hide entire edited
          // paragraphs (including underlines/highlights/bullets) while the HTML
          // inline editor overlay is active.
          const shadow = host.shadowRoot;
          if (shadow && !shadow.querySelector('style[data-typomark-pptx-svg-fix]')) {
            const style = document.createElement('style');
            style.setAttribute('data-typomark-pptx-svg-fix', 'true');
            style.textContent =
              '.paint g[data-pptx-paragraph]:has(.editing-glyphs) { visibility: hidden; }';
            shadow.appendChild(style);
          }
          setLoading(false);
        })
        .catch((err) => {
          if (!cancelled) {
            setLoading(false);
            onError(err instanceof Error ? err.message : 'PPTX 编辑器初始化失败');
          }
        });

      return () => {
        cancelled = true;
        handleRef.current = null;
        try {
          offDirty();
        } catch {
          // Ignore
        }
        try {
          handle.destroy();
        } catch {
          // Ignore
        }
      };
    }, [buffer, fileName, locale, onDirtyChange, onError]);

    return (
      <div className="relative w-full h-full min-h-0 bg-white dark:bg-[#16181d]">
        <div ref={hostRef} className="w-full h-full" />
        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center bg-white/85 dark:bg-[#16181d]/85 text-sm text-neutral-500">
            正在初始化 PowerPoint 幻灯片编辑器…
          </div>
        ) : null}
      </div>
    );
  }
);
