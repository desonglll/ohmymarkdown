import * as React from 'react';
import { cn } from '@/lib/cn';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = 'text', ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(
      'flex h-8.5 w-full rounded-[10px] border border-[var(--ui-border)] bg-[var(--ui-surface-elevated)] px-3 py-1.5 text-[13px] text-[var(--ui-ink)] placeholder:text-[var(--ui-ink-subtle)] transition-all duration-150 hover:border-[var(--ui-border-strong)] focus-visible:outline-none focus-visible:border-[var(--ui-ink)] focus-visible:ring-3 focus-visible:ring-[var(--ui-ring)] disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-[76px] w-full rounded-[10px] border border-[var(--ui-border)] bg-[var(--ui-surface-elevated)] px-3 py-2 text-[13px] text-[var(--ui-ink)] placeholder:text-[var(--ui-ink-subtle)] transition-all duration-150 hover:border-[var(--ui-border-strong)] focus-visible:outline-none focus-visible:border-[var(--ui-ink)] focus-visible:ring-3 focus-visible:ring-[var(--ui-ring)] disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
