/** Monotonic owner for async link and Spotify work, so late replies can be ignored. */
export type LinkRequestState = { request: number };

export type LinkActivity = 'inspect' | 'download' | 'spotify-preview' | 'spotify-search' | 'spotify-import' | 'update';

export type LinkJobState = LinkRequestState & { busy: boolean; activity: LinkActivity | null };

export function nextLinkRequest(state: LinkRequestState): number {
  state.request += 1;
  return state.request;
}

export function linkRequestCurrent(state: LinkRequestState, request: number): boolean {
  return state.request === request;
}

/** Start one main-process link operation and return the token for its panel updates. */
export function beginLinkJob<T extends LinkJobState>(state: T, activity: LinkActivity): number {
  const request = nextLinkRequest(state);
  state.busy = true;
  state.activity = activity;
  return request;
}

/** Invalidate pending panel replies (e.g. after a URL edit) without touching the running job. */
export function invalidateLinkView(state: LinkJobState): void {
  nextLinkRequest(state);
}

/** Release the single main-process link operation. */
export function finishLinkJob(state: LinkJobState): void {
  state.busy = false;
  state.activity = null;
}
