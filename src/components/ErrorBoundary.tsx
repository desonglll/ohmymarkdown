import React, { useState } from 'react';
import {
  ErrorBoundary as ReactErrorBoundary,
  type FallbackProps,
} from 'react-error-boundary';
import {
  ArrowClockwise,
  Check,
  CopySimple,
  WarningOctagon,
} from '@phosphor-icons/react';

export type ErrorBoundaryLevel = 'app' | 'editor' | 'panel';

export interface AppErrorBoundaryProps {
  level: ErrorBoundaryLevel;
  /** Optional title shown in the recovery card. */
  title?: string;
  /** Current raw Markdown content (for `editor` level so users can copy it safely). */
  rawMarkdown?: string;
  /** Optional reset keys passed to `react-error-boundary` (e.g. active docId). */
  resetKeys?: unknown[];
  /** Optional callback when user clicks Retry / Reset. */
  onReset?: () => void;
  children: React.ReactNode;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown runtime error';
  }
}

interface BoundaryFallbackProps extends FallbackProps {
  level: ErrorBoundaryLevel;
  title?: string;
  rawMarkdown?: string;
}

const BoundaryFallback: React.FC<BoundaryFallbackProps> = ({
  error,
  resetErrorBoundary,
  level,
  title,
  rawMarkdown,
}) => {
  const [copied, setCopied] = useState(false);
  const message = getErrorMessage(error);

  const handleCopyMarkdown = () => {
    if (!rawMarkdown) return;
    void navigator.clipboard?.writeText(rawMarkdown).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  if (level === 'panel') {
    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-3 p-6 text-center h-full min-h-[180px]"
        style={{
          backgroundColor: 'var(--panel-bg-color, var(--bg-color))',
          color: 'var(--text-color)',
        }}
      >
        <WarningOctagon size={28} weight="duotone" className="text-amber-500" />
        <div className="space-y-1 max-w-sm">
          <div className="text-sm font-semibold">
            {title || 'Panel encountered an error'}
          </div>
          <p
            className="text-xs break-words opacity-75"
            style={{ color: 'var(--muted-text-color)' }}
          >
            {message}
          </p>
        </div>
        <button
          type="button"
          onClick={resetErrorBoundary}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors hover:brightness-95"
          style={{
            backgroundColor: 'var(--bg-color)',
            borderColor: 'var(--border-color)',
            color: 'var(--heading-color)',
          }}
        >
          <ArrowClockwise size={14} weight="bold" />
          <span>重试 / Retry</span>
        </button>
      </div>
    );
  }

  const isAppLevel = level === 'app';

  return (
    <div
      role="alert"
      className={`flex items-center justify-center p-6 ${
        isAppLevel ? 'w-screen h-screen' : 'flex-1 w-full h-full min-h-[280px]'
      }`}
      style={{
        backgroundColor: 'var(--bg-color, #ffffff)',
        color: 'var(--text-color, #1f2328)',
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-6 space-y-4 shadow-lg"
        style={{
          backgroundColor: 'var(--panel-bg-color, #f6f8fa)',
          borderColor: 'var(--border-color, #d0d7de)',
        }}
      >
        <div className="flex items-start gap-3">
          <WarningOctagon
            size={26}
            weight="duotone"
            className="shrink-0 mt-0.5 text-rose-500"
          />
          <div className="min-w-0 space-y-1">
            <h2
              className="text-base font-semibold"
              style={{ color: 'var(--heading-color, #1f2328)' }}
            >
              {title ||
                (isAppLevel
                  ? 'OhMyMarkdown 遇到了意外错误'
                  : '编辑器渲染出现异常（您的文档内容安全）')}
            </h2>
            <p
              className="text-xs leading-relaxed"
              style={{ color: 'var(--muted-text-color, #656d76)' }}
            >
              {isAppLevel
                ? '可以尝试恢复视图或刷新页面。本地离线缓存与云端同步数据均不受影响。'
                : '本次异常已被隔离，不会影响左侧文件树或云端数据。您可以先一键复制当前 Markdown 原文，再点击恢复。'}
            </p>
          </div>
        </div>

        <pre
          className="text-[11px] font-mono rounded-lg p-3 overflow-auto max-h-28 border whitespace-pre-wrap break-words"
          style={{
            backgroundColor: 'var(--bg-color, #ffffff)',
            borderColor: 'var(--subtle-border-color, #e5e7eb)',
            color: 'var(--muted-text-color, #57606a)',
          }}
        >
          {message}
        </pre>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={resetErrorBoundary}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-color, #0969da)',
              color: '#ffffff',
            }}
          >
            <ArrowClockwise size={14} weight="bold" />
            <span>恢复视图 / Recover</span>
          </button>

          {rawMarkdown !== undefined ? (
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors hover:brightness-95"
              style={{
                backgroundColor: 'var(--bg-color, #ffffff)',
                borderColor: 'var(--border-color, #d0d7de)',
                color: 'var(--heading-color, #1f2328)',
              }}
            >
              {copied ? (
                <Check size={14} weight="bold" className="text-emerald-600" />
              ) : (
                <CopySimple size={14} weight="regular" />
              )}
              <span>{copied ? '已复制原文' : '复制文档原文 (.md)'}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors hover:brightness-95"
            style={{
              backgroundColor: 'transparent',
              borderColor: 'var(--border-color, #d0d7de)',
              color: 'var(--muted-text-color, #656d76)',
            }}
          >
            <span>刷新页面 / Reload</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const AppErrorBoundary: React.FC<AppErrorBoundaryProps> = ({
  level,
  title,
  rawMarkdown,
  resetKeys,
  onReset,
  children,
}) => {
  return (
    <ReactErrorBoundary
      resetKeys={resetKeys}
      onReset={onReset}
      onError={(error, info) => {
        console.error(`[OhMyMarkdown ErrorBoundary:${level}]`, error, info.componentStack);
      }}
      fallbackRender={(props) => (
        <BoundaryFallback
          {...props}
          level={level}
          title={title}
          rawMarkdown={rawMarkdown}
        />
      )}
    >
      {children}
    </ReactErrorBoundary>
  );
};
