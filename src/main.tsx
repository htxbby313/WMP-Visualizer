import {Component, type ErrorInfo, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {isRunningInsideDiscord} from './lib/discordActivity';
import './index.css';

if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
  void import('@oddbird/popover-polyfill');
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{children: ReactNode}, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {hasError: false};

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return {hasError: true};
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled by fallback UI
  }

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-screen bg-[#0b0d10] text-zinc-100 flex flex-col items-center justify-center p-6 text-center gap-4">
          <h1 className="text-lg font-bold tracking-tight text-white">WMP Visualizer</h1>
          <p className="text-sm text-slate-400 max-w-md">
            The display ran into a loading error. Reload to reconnect.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-sm font-semibold rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 cursor-pointer"
          >
            Reload Visualizer
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Recover automatically if a stale cached HTML chunk fails to load after a redeploy
window.addEventListener('vite:preloadError', () => {
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);

// Only register the PWA service worker in top-level browser tabs—never inside Discord or iframes
try {
  const inIframe = window.self !== window.top;
  const inDiscord = isRunningInsideDiscord();
  if (inIframe || inDiscord) {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) {
          void reg.unregister();
        }
      }).catch(() => {});
    }
  } else {
    registerSW({
      immediate: true,
      onRegisterError() {
        // Never block app rendering if SW registration fails
      },
    });
  }
} catch {
  // Ignore SW restrictions in sandboxed environments
}
