import { performance } from 'node:perf_hooks';

/**
 * Tracks time spent inside a blocking operation such as an OS key store call.
 * Deadlines can subtract that time so an unlock prompt does not count toward an
 * extension timeout.
 */
export type ActivityPause = {
  begin(): () => void;
  run<T>(fn: () => T): T;
  pausedMs(): number;
};

export function createActivityPause(): ActivityPause {
  let active = 0;
  let pausedSince = 0;
  let pausedTotal = 0;

  function begin(): () => void {
    if (active === 0) pausedSince = performance.now();
    active += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      active -= 1;
      if (active === 0) pausedTotal += performance.now() - pausedSince;
    };
  }

  return {
    begin,
    run<T>(fn: () => T): T {
      const end = begin();
      try {
        return fn();
      } finally {
        end();
      }
    },
    pausedMs() {
      return pausedTotal + (active > 0 ? performance.now() - pausedSince : 0);
    },
  };
}

/** Run a promise with a timeout, not counting time recorded by an activity pause. */
export function withTimeout<T>(
  value: T | PromiseLike<T>,
  timeoutMs: number,
  label: string,
  activity?: ActivityPause,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = performance.now();
    // Only pause time that overlaps this timeout counts. pausedMs() is a running
    // total, so subtract the total at the start of this timeout.
    const pausedAtStart = activity ? activity.pausedMs() : 0;
    const remaining = () => {
      const paused = (activity ? activity.pausedMs() : 0) - pausedAtStart;
      return timeoutMs - (performance.now() - started - paused);
    };
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      complete();
    };
    const check = () => {
      if (settled) return;
      const left = remaining();
      if (left <= 0) {
        const error = new Error(`${label} timed out after ${timeoutMs} ms`);
        (error as Error & { timedOut?: boolean }).timedOut = true;
        finish(() => reject(error));
        return;
      }
      timer = setTimeout(check, Math.max(1, Math.ceil(left)));
    };
    timer = setTimeout(check, timeoutMs);
    Promise.resolve(value).then(
      (result) => finish(() => resolve(result)),
      (err) => finish(() => reject(err)),
    );
  });
}
