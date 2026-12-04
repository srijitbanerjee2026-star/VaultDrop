import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

/** Errors that mean "the server isn't reachable right now" rather than "the request was wrong". */
export const isUnavailable = (e: unknown) =>
  e instanceof ApiError && (e.code === 'NETWORK_ERROR' || e.code === 'BACKEND_UNAVAILABLE' || e.status === 502 || e.status === 503 || e.status === 504);

type State<T> =
  | { status: 'loading'; attempt: number }
  | { status: 'ok'; data: T }
  | { status: 'error'; error: ApiError; waiting: boolean };

/**
 * Runs `load` and, while the server is unreachable (e.g. still starting), retries with backoff for up to
 * ~30 s before giving up. Other errors (404, 410…) are returned immediately.
 */
export function useRetryingLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<State<T>>({ status: 'loading', attempt: 0 });
  const timer = useRef<number>();
  const alive = useRef(true);

  const run = useCallback(
    async (attempt = 0) => {
      window.clearTimeout(timer.current);
      try {
        const data = await load();
        if (alive.current) setState({ status: 'ok', data });
      } catch (e) {
        if (!alive.current) return;
        const err = e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', 'Something went wrong.');
        const retry = isUnavailable(err) && attempt < 12;
        setState({ status: 'error', error: err, waiting: retry });
        if (retry) timer.current = window.setTimeout(() => void run(attempt + 1), Math.min(1000 * 1.5 ** attempt, 5000));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  );

  useEffect(() => {
    alive.current = true;
    setState({ status: 'loading', attempt: 0 });
    void run();
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, [run]);

  return { state, reload: () => run(0), setData: (data: T) => setState({ status: 'ok', data }) };
}
