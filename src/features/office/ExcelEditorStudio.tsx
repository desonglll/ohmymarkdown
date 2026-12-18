import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createUniver, LocaleType, mergeLocales, type IWorkbookData } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import UniverPresetSheetsCoreZhCN from '@univerjs/preset-sheets-core/locales/zh-CN';
import UniverPresetSheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US';
import UniverPresetSheetsCoreJaJP from '@univerjs/preset-sheets-core/locales/ja-JP';
import '@univerjs/preset-sheets-core/lib/index.css';
import {
  excelBufferToUniverWorkbook,
  univerWorkbookToExcelBuffer,
} from './excelUniverBridge';
import type { OfficeStudioEditorHandle } from './WordEditorStudio';

export interface ExcelEditorStudioProps {
  buffer: ArrayBuffer;
  format: 'xlsx' | 'csv';
  fileName: string;
  isDark: boolean;
  locale: string;
  onDirtyChange: (dirty: boolean) => void;
  onError: (message: string) => void;
}

function resolveUniverLocale(appLocale: string): LocaleType {
  const lower = appLocale.toLowerCase();
  if (lower.startsWith('zh')) return LocaleType.ZH_CN;
  if (lower.startsWith('ja')) return LocaleType.JA_JP;
  return LocaleType.EN_US;
}

export const ExcelEditorStudio = forwardRef<OfficeStudioEditorHandle, ExcelEditorStudioProps>(
  function ExcelEditorStudio(
    { buffer, format, fileName, isDark, locale, onDirtyChange, onError },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement>(null);
    const apiRef = useRef<ReturnType<typeof createUniver>['univerAPI'] | null>(null);
    const [loading, setLoading] = useState(true);

    useImperativeHandle(
      ref,
      () => ({
        async exportBytes() {
          const api = apiRef.current;
          if (!api) return null;
          const wb = api.getActiveWorkbook();
          if (!wb) return null;
          // Flush any active cell edit before reading snapshot
          try {
            await (wb as unknown as { endEditingAsync?: (save?: boolean) => Promise<boolean> }).endEditingAsync?.(true);
          } catch {
            // Ignore if not currently editing a cell
          }
          const snapshot = wb.save() as IWorkbookData;
          return univerWorkbookToExcelBuffer(snapshot);
        },
      }),
      []
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;

      let cancelled = false;
      let univerInstance: ReturnType<typeof createUniver>['univer'] | null = null;
      let commandDisposable: { dispose: () => void } | null = null;
      const mountNode = document.createElement('div');
      mountNode.style.width = '100%';
      mountNode.style.height = '100%';
      host.innerHTML = '';
      host.appendChild(mountNode);
      setLoading(true);

      (async () => {
        try {
          const univerLocale = resolveUniverLocale(locale);
          const workbookData = await excelBufferToUniverWorkbook(
            buffer,
            format,
            fileName,
            univerLocale
          );
          if (cancelled) return;

          const { univer, univerAPI } = createUniver({
            locale: univerLocale,
            locales: {
              [LocaleType.ZH_CN]: mergeLocales(UniverPresetSheetsCoreZhCN),
              [LocaleType.EN_US]: mergeLocales(UniverPresetSheetsCoreEnUS),
              [LocaleType.JA_JP]: mergeLocales(UniverPresetSheetsCoreJaJP),
            },
            darkMode: isDark,
            presets: [
              UniverSheetsCorePreset({
                container: mountNode,
              }),
            ],
          });

          if (cancelled) {
            queueMicrotask(() => univer.dispose());
            return;
          }

          univerInstance = univer;
          apiRef.current = univerAPI;
          univerAPI.createWorkbook(workbookData);

          // Wait briefly for initial formula recalculation mutations before tracking user edits
          let readyForDirty = false;
          window.setTimeout(() => {
            readyForDirty = true;
          }, 600);

          commandDisposable = univerAPI.addEvent(
            univerAPI.Event.CommandExecuted,
            (command) => {
              if (!readyForDirty) return;
              const id = command?.id || '';
              if (
                id.startsWith('sheet.command.') &&
                !id.includes('set-selections') &&
                !id.includes('scroll') &&
                !id.includes('activate') &&
                !id.includes('zoom')
              ) {
                onDirtyChange(true);
              }
            }
          );

          setLoading(false);
        } catch (err) {
          if (cancelled) return;
          setLoading(false);
          onError(err instanceof Error ? err.message : 'Excel 工作簿解析失败');
        }
      })();

      return () => {
        cancelled = true;
        apiRef.current = null;
        try {
          commandDisposable?.dispose();
        } catch {
          // Ignore
        }
        const toDispose = univerInstance;
        univerInstance = null;
        if (toDispose) {
          queueMicrotask(() => {
            try {
              toDispose.dispose();
            } catch {
              // Ignore disposal errors
            }
            mountNode.remove();
          });
        } else {
          mountNode.remove();
        }
      };
    }, [buffer, format, fileName, locale, onDirtyChange, onError]);

    // Sync theme toggle dynamically without remounting workbook
    useEffect(() => {
      try {
        apiRef.current?.toggleDarkMode(isDark);
      } catch {
        // Ignore if not mounted yet
      }
    }, [isDark]);

    return (
      <div className="relative w-full h-full min-h-0">
        <div ref={hostRef} className="w-full h-full" />
        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80 dark:bg-[#16181d]/80 text-sm text-neutral-500">
            正在初始化 Excel 表格引擎…
          </div>
        ) : null}
      </div>
    );
  }
);
