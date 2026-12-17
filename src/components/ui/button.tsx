import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-medium transition-all duration-150 cursor-pointer select-none active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-ring)] disabled:pointer-events-none disabled:opacity-42',
  {
    variants: {
      variant: {
        default:
          'border border-[var(--ui-border)] bg-[var(--ui-surface-elevated)] text-[var(--ui-ink-body)] hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)]',
        primary:
          'border border-transparent bg-[var(--ui-cta-bg)] text-[var(--ui-cta-fg)] hover:bg-[var(--ui-cta-bg-hover)] shadow-[var(--elev-xs)]',
        secondary:
          'border border-transparent bg-[var(--ui-pill-bg)] text-[var(--ui-pill-fg)] hover:bg-[var(--ui-pill-bg-hover)]',
        ghost:
          'rounded-lg border border-transparent bg-transparent text-[var(--ui-ink-body)] hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)]',
        destructive:
          'border border-transparent bg-[var(--ui-danger)] text-white hover:opacity-92',
        outline:
          'border border-[var(--ui-border)] bg-transparent text-[var(--ui-ink-body)] hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)]',
      },
      size: {
        xs: 'h-6 px-2.5 text-[11px]',
        sm: 'h-7 px-3 text-xs',
        md: 'h-8 px-3.5 text-[12.5px]',
        lg: 'h-10 px-5 text-[13.5px]',
        icon: 'h-7 w-7 rounded-full p-0',
        'icon-sm': 'h-6 w-6 rounded-full p-0',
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
