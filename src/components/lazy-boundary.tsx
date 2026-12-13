"use client";
import { Component, Fragment, lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from "react";

/** Wraps React/Preact `lazy` so a failed chunk download can be discarded and retried cleanly. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function resettableLazy<T extends ComponentType<any>>(loader: () => Promise<{ default: T }>) {
  let current = lazy(loader);
  function Resettable(props: ComponentProps<T>) {
    const Target = current;
    return <Target {...props} />;
  }
  Resettable.reset = () => { current = lazy(loader); };
  return Resettable;
}

interface LazyBoundaryProps {
  label: string;
  children: ReactNode;
  /** Suppress loading and error UI for optional background chunks. */
  silent?: boolean;
  /** Hide loading/error UI while a persistent host (such as Credits or PictureMenu) is closed. */
  visible?: boolean;
  onRetry?: () => void;
  onClose?: () => void;
}

interface LazyBoundaryState {
  hasError: boolean;
  attempt: number;
}

export class LazyBoundary extends Component<LazyBoundaryProps, LazyBoundaryState> {
  state: LazyBoundaryState = { hasError: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<LazyBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch() {
    // Error is contained locally and surfaced via the recovery dialog (or ignored when silent).
  }

  componentDidUpdate(prevProps: LazyBoundaryProps) {
    if (prevProps.visible !== false && this.props.visible === false && this.state.hasError) {
      this.props.onRetry?.();
      this.setState(({ attempt }) => ({ hasError: false, attempt: attempt + 1 }));
    }
  }

  componentWillUnmount() {
    if (this.state.hasError) this.props.onRetry?.();
  }

  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempt }) => ({ hasError: false, attempt: attempt + 1 }));
  };

  private dismiss = () => {
    this.props.onRetry?.();
    this.setState(({ attempt }) => ({ hasError: false, attempt: attempt + 1 }));
    this.props.onClose?.();
  };

  render() {
    const { label, children, silent = false, visible = true, onClose } = this.props;
    const { hasError, attempt } = this.state;
    if (hasError) {
      if (silent || !visible) return null;
      return (
        <>
          {onClose ? <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[2px]" onClick={this.dismiss} /> : null}
          <div role="alertdialog" aria-modal="true" aria-label={label}
            className="reader-appearance fixed top-1/2 left-1/2 z-50 w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-ink/15 bg-reader-glass p-4 text-ink shadow-2xl backdrop-blur-2xl backdrop-saturate-150">
            <p className="text-sm font-medium text-ink">Couldn’t load {label}.</p>
            <p className="mt-1 text-xs text-ink/(--quiet-60)">Check your connection and try again.</p>
            <div className="mt-4 flex items-center justify-end gap-2">
              {onClose ? (
                <button type="button" onClick={this.dismiss}
                  className="min-h-9 rounded-full px-3.5 text-sm text-ink/80 transition-colors hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink">
                  Close
                </button>
              ) : null}
              <button type="button" onClick={this.retry}
                className="min-h-9 rounded-full bg-ink px-4 text-sm font-medium text-paper transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
                Try again
              </button>
            </div>
          </div>
        </>);
    }
    const fallback = silent || !visible ? null : (
      <>
        {onClose ? <div aria-hidden="true" className="fixed inset-0 z-30" onClick={onClose} /> : null}
        <div role="status" aria-live="polite"
          className="liquid-glass spread-dock pointer-events-none fixed bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-medium text-ink/85 shadow-lg">
          Loading {label}…
        </div>
      </>
    );
    return (
      <Suspense fallback={fallback}>
        <Fragment key={attempt}>{children}</Fragment>
      </Suspense>);
  }
}
