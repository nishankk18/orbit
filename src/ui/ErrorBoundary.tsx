import { TriangleAlert } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

import { reportError } from '../lib/errorReporting';
import { Button } from './Button';

/** A lazy screen that failed to download: usually a deploy replaced the files this tab knew. */
export function isChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|ChunkLoadError/i.test(message);
}

type Props = {
  children: ReactNode;
  /** Changing it clears the error (for example the route, so navigating away recovers). */
  resetKey?: unknown;
  fallback?: (error: Error, reset: () => void) => ReactNode;
};
type State = { error: Error | null; resetKey: unknown };

/**
 * Keeps one broken screen from blanking the whole app: without a boundary React unmounts the
 * entire tree on a render error, sidebar included.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.resetKey) ? null : { error: null, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    reportError('render', error, info.componentStack ?? '');
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error, this.reset);
    return <ScreenError error={error} onRetry={this.reset} />;
  }
}

export function ScreenError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const chunk = isChunkError(error);
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-3 flex size-11 items-center justify-center rounded-2xl bg-muted text-ink-3">
        <TriangleAlert size={20} />
      </div>
      <div className="text-[15px] font-semibold text-ink">{chunk ? 'Orbit has been updated' : 'This screen hit a problem'}</div>
      <div className="mt-1 max-w-sm text-[13px] text-ink-3">
        {chunk ? 'Reload to get the latest version. Nothing you saved is lost.' : 'Your work is saved. Try again, or reload the page if it keeps happening.'}
      </div>
      <div className="mt-4 flex gap-2">
        {!chunk && (
          <Button variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        )}
        <Button variant="primary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    </div>
  );
}
