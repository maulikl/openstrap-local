import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  title?: string;
  resetKey?: string | number;
  onReturnToOverview?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render/lifecycle errors and offers a clean retry or return to Overview. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('ErrorBoundary caught an error', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = () => {
    this.setState({ error: null });
  };

  private handleOverview = () => {
    this.setState({ error: null });
    if (this.props.onReturnToOverview) {
      this.props.onReturnToOverview();
      return;
    }
    try {
      window.location.hash = '#/overview';
      window.location.reload();
    } catch {
      /* navigation unavailable (e.g. test environment) */
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    const title = this.props.title ?? 'Something went wrong';
    const message = this.state.error.message || 'An unexpected error interrupted this view.';

    return (
      <div className="flex min-h-[280px] w-full items-center justify-center p-4 sm:p-6" role="alert">
        <div className="surface sheen relative w-full max-w-[480px] overflow-hidden p-6 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl border border-rose/25 bg-rose/10 text-rose">
            <AlertTriangle size={19} />
          </span>
          <h2 className="mt-4 text-[16px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          <p className="mx-auto mt-1.5 max-w-[380px] break-words text-[12px] leading-relaxed text-muted">{message}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="ring-focus inline-flex items-center gap-1.5 rounded-lg bg-emerald px-3.5 py-2 text-[12.5px] font-medium text-[#04120c] transition-colors hover:bg-[#0ea472]"
            >
              <RotateCcw size={13} /> Retry view
            </button>
            <button
              type="button"
              onClick={this.handleOverview}
              className="ring-focus inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3.5 py-2 text-[12.5px] font-medium text-dim transition-colors hover:border-line-strong hover:bg-elevated hover:text-ink"
            >
              <Home size={13} /> Return to Overview
            </button>
          </div>
        </div>
      </div>
    );
  }
}
