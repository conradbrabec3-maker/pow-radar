import { Component, type ErrorInfo, type ReactNode } from "react";

/** Last line of defence (§7 "never crash"): show what broke and offer a reload. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Pow Radar crashed", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash">
        <div className="card crash__card">
          <h2 className="modal__title">Something went wrong</h2>
          <p className="modal__note">Pow Radar hit an error it couldn't recover from. Your favourites and settings are saved.</p>
          <pre className="crash__detail">{String(this.state.error.message || this.state.error)}</pre>
          <button type="button" className="primary-button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
