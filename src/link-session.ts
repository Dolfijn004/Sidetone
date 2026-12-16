/** Monotonic owner for async link and Spotify work, so late replies can be ignored. */
export type LinkRequestState = { request: number };

export function nextLinkRequest(state: LinkRequestState): number {
  state.request += 1;
  return state.request;
}

export function linkRequestCurrent(state: LinkRequestState, request: number): boolean {
  return state.request === request;
}
