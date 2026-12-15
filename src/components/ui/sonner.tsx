import { Toaster as SonnerToaster, toast } from 'sonner';
import type { TyporaTheme } from '@/types';

export interface AppToasterProps {
  theme: TyporaTheme;
}

export function AppToaster({ theme }: AppToasterProps) {
  return (
    <SonnerToaster
      theme={theme === 'night' ? 'dark' : 'light'}
      position="bottom-center"
      offset={38}
      richColors={false}
      closeButton={false}
      toastOptions={{
        duration: 2800,
        style: {
          background: 'var(--panel-bg-color)',
          color: 'var(--text-color)',
          border: '1px solid var(--border-color)',
          boxShadow: 'var(--shadow-lg)',
          fontFamily: 'var(--font-body)',
          fontSize: '12.5px',
          borderRadius: '10px',
        },
      }}
    />
  );
}

export { toast };
