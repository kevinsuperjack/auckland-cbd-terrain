import React from 'react';

function safeReloadUrl(): string {
  const current = new URL(window.location.href);
  const clean = new URL(current.pathname, current.origin);
  for (const key of ['mode', 'shared', 'campus', 'list']) {
    const val = current.searchParams.get(key);
    if (val) clean.searchParams.set(key, val);
  }
  return clean.toString();
}

/** Shows a way back instead of a blank page if something unexpected breaks. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-slate-100">
        <p>Something went wrong and the map stopped. Reload to start again.</p>
        <button
          type="button"
          onClick={() => window.location.assign(safeReloadUrl())}
          className="min-h-10 rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
        >
          Reload
        </button>
      </div>
    );
  }
}
