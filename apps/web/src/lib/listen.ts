// Listen Together (D-058): the shared session and the clock both players follow.

export interface ListenSession {
  queue: string[];
  track: number;
  playing: boolean;
  position_ms: number;
  /** Server time (ms) when `position_ms` was true. */
  at: number;
  version: number;
  updated_by: string | null;
}

/** What the server answers: the session and its clock at answer time. */
export interface ListenState {
  session: ListenSession;
  now: number;
}

export interface ListenChange {
  version: number;
  queue?: string[];
  track?: number;
  playing?: boolean;
  position_ms?: number;
}

/**
 * Server clock minus this device's clock, from one round trip: the server
 * read its clock roughly halfway between sending and receiving.
 */
export function clockOffset(sentAt: number, receivedAt: number, serverNow: number): number {
  return serverNow - (sentAt + receivedAt) / 2;
}

/** Where the shared track should be now, in seconds. */
export function expectedSeconds(s: ListenSession, serverNow: number): number {
  const moved = s.playing ? Math.max(0, serverNow - s.at) : 0;
  return (s.position_ms + moved) / 1000;
}

/** Past this, jump; below it, nudge the speed so nobody hears a skip. */
export const SEEK_AT = 1;
const IGNORE_BELOW = 0.08;

/**
 * How to bring a local player at `actual` seconds back to `expected`:
 * seek for big gaps, play up to 5% faster or slower for small ones.
 */
export function correction(actual: number, expected: number): { seek: number } | { rate: number } {
  const drift = actual - expected;
  if (Math.abs(drift) >= SEEK_AT) return { seek: expected };
  if (Math.abs(drift) < IGNORE_BELOW) return { rate: 1 };
  // Behind (drift < 0) → faster; ahead → slower. Catch up within about 2–20 s.
  return { rate: drift < 0 ? 1.05 : 0.95 };
}

export const listenContentUrl = (id: string) => `/api/v1/listen/files/${encodeURIComponent(id)}/content`;
