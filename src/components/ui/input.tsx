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
      'flex h-8 w-full rounded-md border border-[var(--border-color)] bg-[var(--bg-color)] px-2.5 py-1 text-[13px] text-[var(--text-color)] placeholder:text-[var(--muted-text-color)]/75 transition-colors focus-visible:outline-none focus-visible:border-[var(--accent-color)] focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/20 disabled:cursor-not-allowed disabled:opacity-50',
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
      'flex min-h-[72px] w-full rounded-md border border-[var(--border-color)] bg-[var(--bg-color)] px-2.5 py-2 text-[13px] text-[var(--text-color)] placeholder:text-[var(--muted-text-color)]/75 transition-colors focus-visible:outline-none focus-visible:border-[var(--accent-color)] focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/20 disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';
