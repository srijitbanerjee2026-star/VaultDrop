import { useEffect, useState } from 'react';

/** Current time, refreshed on an interval, so relative times ("in 42 minutes") stay accurate on screen. */
export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}
