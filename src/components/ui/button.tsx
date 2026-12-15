import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-color)]/50 disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--border-color)] bg-[var(--panel-bg-color)] text-[var(--text-color)] hover:bg-[var(--hover-bg)]',
        primary:
          'border border-transparent bg-[var(--accent-color)] text-[var(--accent-fg,#ffffff)] hover:opacity-92 shadow-xs',
        secondary:
          'border border-[var(--subtle-border-color)] bg-[var(--side-bar-bg-color)] text-[var(--text-color)] hover:bg-[var(--hover-bg)]',
        ghost:
          'border border-transparent bg-transparent text-[var(--text-color)] hover:bg-[var(--hover-bg)]',
        destructive:
          'border border-transparent bg-[var(--danger-color,#dc2626)] text-white hover:opacity-92',
        outline:
          'border border-[var(--border-color)] bg-transparent text-[var(--text-color)] hover:bg-[var(--hover-bg)]',
      },
      size: {
        xs: 'h-6 px-2 text-[11px]',
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-8 px-3 text-[12.5px]',
        lg: 'h-9 px-4 text-sm',
        icon: 'h-7 w-7 p-0',
        'icon-sm': 'h-6 w-6 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type = 'button', ...props }, ref) => {
    const Comp = asChild ? Slot.Root : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export { buttonVariants };
