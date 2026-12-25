import { Observable } from 'rxjs';

/**
 * Hands an observable's result to a promise, and unsubscribes when the caller's signal aborts. The kit's search passes
 * a signal and drops any answer for a query it no longer shows; this keeps that request from running on.
 */
export function until<T>(obs: Observable<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const sub = obs.subscribe({ next: resolve, error: reject });
    signal.addEventListener('abort', () => sub.unsubscribe(), { once: true });
  });
}
