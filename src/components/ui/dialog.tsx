import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { AnimatePresence, motion } from 'motion/react';
import { X } from '@phosphor-icons/react';
import { cn } from '@/lib/cn';
import { EASE_SCRIM_IN, EXIT_FAST, SPRING_DIALOG } from '@/utils/motionPresets';

const DialogOpenContext = React.createContext<boolean | undefined>(undefined);

export const Dialog: React.FC<
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>
> = ({ open, defaultOpen, onOpenChange, children, ...props }) => {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    Boolean(defaultOpen)
  );
  const isControlled = open !== undefined;
  const resolvedOpen = isControlled ? open : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  return (
    <DialogOpenContext.Provider value={resolvedOpen}>
      <DialogPrimitive.Root
        open={resolvedOpen}
        onOpenChange={handleOpenChange}
        {...props}
      >
        {children}
      </DialogPrimitive.Root>
    </DialogOpenContext.Provider>
  );
};

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

export const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-[100] bg-[var(--ui-backdrop)]',
      className
    )}
    {...props}
  />
));
DialogOverlay.displayName = 'DialogOverlay';

export interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  showCloseButton?: boolean;
  closeLabel?: string;
  /**
   * `'center'` (default) centers standard dialogs vertically.
   * `'top'` anchors Spotlight-style search & command palettes near the top
   * so the search bar never jumps vertically as results expand or collapse.
   */
  position?: 'center' | 'top';
}

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      style,
      children,
      showCloseButton = false,
      closeLabel = 'Close',
      position = 'center',
      ...props
    },
    ref
  ) => {
    const isOpen = React.useContext(DialogOpenContext);
    const isTopAnchored = position === 'top';

    const panelContent = (
      <>
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            aria-label={closeLabel}
            className="absolute right-3.5 top-3.5 inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--ui-ink-muted)] transition-colors hover:bg-[var(--ui-surface-hover)] hover:text-[var(--ui-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-ring)] cursor-pointer"
          >
            <X size={15} weight="bold" />
          </DialogPrimitive.Close>
        )}
      </>
    );

    const panelClassName = cn(
      'pointer-events-auto relative flex max-h-[88dvh] w-[calc(100vw-24px)] max-w-lg flex-col overflow-hidden rounded-[18px] border border-[var(--ui-border)] bg-[var(--ui-surface-elevated)] text-[var(--ui-ink-body)] shadow-[var(--elev-lg)] focus:outline-none',
      className
    );

    return (
      <AnimatePresence>
        {isOpen ? (
          <DialogPortal forceMount>
            {/* Clean, zero-blur-jank scrim: locked 120fps on Safari & Chrome */}
            <DialogPrimitive.Overlay forceMount asChild>
              <motion.div
                key="dialog-scrim"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: EASE_SCRIM_IN }}
                exit={{ opacity: 0, transition: EXIT_FAST }}
                className="fixed inset-0 z-[100] bg-[var(--ui-backdrop)]"
              />
            </DialogPrimitive.Overlay>

            {/* Flex viewport container eliminates -translate-x-1/2 -translate-y-1/2
                subpixel blur-snap on Safari while letting outside clicks pass to Overlay */}
            <div
              className={cn(
                'fixed inset-0 z-[101] flex justify-center px-3 sm:px-5 pointer-events-none',
                isTopAnchored
                  ? 'items-start pt-[8vh] sm:pt-[11vh] pb-6'
                  : 'items-center py-4 sm:py-6'
              )}
            >
              <DialogPrimitive.Content ref={ref} forceMount asChild {...props}>
                <motion.div
                  key="dialog-panel"
                  initial={{
                    opacity: 0,
                    scale: isTopAnchored ? 0.968 : 0.96,
                    y: isTopAnchored ? -10 : 12,
                  }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    y: 0,
                    transition: SPRING_DIALOG,
                  }}
                  exit={{
                    opacity: 0,
                    scale: 0.975,
                    y: isTopAnchored ? -6 : 8,
                    transition: EXIT_FAST,
                  }}
                  className={panelClassName}
                  style={{
                    transformOrigin: isTopAnchored ? 'top center' : 'center center',
                    ...style,
                  }}
                >
                  {panelContent}
                </motion.div>
              </DialogPrimitive.Content>
            </div>
          </DialogPortal>
        ) : null}
      </AnimatePresence>
    );
  }
);
DialogContent.displayName = 'DialogContent';

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 border-b border-[var(--ui-border-subtle)] px-5 py-3.5',
        className
      )}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-end gap-2 border-t border-[var(--ui-border-subtle)] bg-[var(--ui-surface-rail)] px-5 py-3',
        className
      )}
      {...props}
    />
  );
}

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      'text-[14.5px] font-semibold tracking-[-0.02em] text-[var(--ui-ink)]',
      className
    )}
    {...props}
  />
));
DialogTitle.displayName = 'DialogTitle';

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-xs text-[var(--ui-ink-muted)]', className)}
    {...props}
  />
));
DialogDescription.displayName = 'DialogDescription';
