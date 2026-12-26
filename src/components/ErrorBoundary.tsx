import React from 'react';

/** Shows a way back instead of a blank page if something unexpected breaks. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-slate-950 p-6 text-center text-slate-100">
        <p>Something went wrong and the map stopped. Reload to start again.</p>
        <button
          type="button"
          onClick={() => window.location.assign(window.location.pathname)}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold hover:bg-sky-500"
        >
          Reload
        </button>
      </div>
    );
  }
}
