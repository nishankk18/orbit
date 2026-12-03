import { useCallback, useEffect, useRef, useState } from 'react';

import { AiError } from './api';

export type AiState<T> = { status: 'idle' } | { status: 'loading' } | { status: 'done'; data: T } | { status: 'error'; error: AiError };

/**
 * One AI request at a time; a newer run (or unmounting) makes an older answer arrive to nobody.
 * `auto` starts the first request on mount, once: each request spends one of the workspace's daily
 * AI requests, so StrictMode's double mount must not send two.
 */
export function useAiRequest<T>(run: () => Promise<T>, { auto = false } = {}) {
  const [state, setState] = useState<AiState<T>>({ status: auto ? 'loading' : 'idle' });
  const seq = useRef(0);
  const alive = useRef(true);
  const started = useRef(false);
  const start = useCallback(() => {
    const mine = ++seq.current;
    setState({ status: 'loading' });
    const current = () => alive.current && mine === seq.current;
    run().then(
      (data) => current() && setState({ status: 'done', data }),
      (e: unknown) => current() && setState({ status: 'error', error: e instanceof AiError ? e : new AiError('other', 'Orbit AI could not answer right now. Please try again.') }),
    );
  }, [run]);
  useEffect(() => {
    alive.current = true;
    if (auto && !started.current) {
      started.current = true;
      start();
    }
    return () => {
      alive.current = false;
    };
    // Mount only: later runs are the caller's to start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reset = useCallback(() => {
    seq.current += 1;
    setState({ status: 'idle' });
  }, []);
  return { state, start, reset };
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
