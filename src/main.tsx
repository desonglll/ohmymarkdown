import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import { App } from './App';
import { AppErrorBoundary } from './components/ErrorBoundary';
import { extractShareTokenFromPathname } from './store/shareApi';

const PublicShareView = lazy(() =>
  import('./components/PublicShareView').then((m) => ({ default: m.PublicShareView }))
);

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.location.protocol === 'https:'
) {
  window.addEventListener('load', () => {
    let refreshing = false;

    const notifyUpdateReady = (worker: ServiceWorker | null) => {
      if (!worker) return;
      window.dispatchEvent(
        new CustomEvent('ohmymarkdown:sw-updated', {
          detail: {
            applyUpdate: () => {
              worker.postMessage({ type: 'SKIP_WAITING' });
            },
          },
        })
      );
    };

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // Already waiting from an earlier visit
        if (registration.waiting && navigator.serviceWorker.controller) {
          notifyUpdateReady(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              notifyUpdateReady(installing);
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW registration failure in restricted environments
      });
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  const publicShareToken =
    typeof window !== 'undefined'
      ? extractShareTokenFromPathname(window.location.pathname)
      : null;

  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <AppErrorBoundary level="app">
        {publicShareToken ? (
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center text-sm opacity-70">
                Loading shared document…
              </div>
            }
          >
            <PublicShareView token={publicShareToken} />
          </Suspense>
        ) : (
          <App />
        )}
      </AppErrorBoundary>
    </React.StrictMode>
  );
}
