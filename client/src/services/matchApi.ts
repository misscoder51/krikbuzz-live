import { ApiError } from './authApi';
import type { MatchBallsResponse, MatchesResponse } from '../types/match';

export const DEFAULT_RECENT_BALLS_TAIL = 30;

async function parseJsonSafe(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function fetchMatches(): Promise<MatchesResponse> {
  const response = await fetch('/api/matches');
  const data = await parseJsonSafe(response);

  if (!response.ok) {
    const err = data as { error?: { message?: string } } | null;
    throw new ApiError(
      response.status,
      err?.error?.message || `Unable to load matches (status ${response.status})`
    );
  }

  return data as MatchesResponse;
}

export async function fetchMatchBalls(
  matchId: string,
  since: number = 0
): Promise<MatchBallsResponse> {
  const safeSince = Number.isSafeInteger(since) && since >= 0 ? since : 0;
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}`
  );
  const data = await parseJsonSafe(response);

  if (!response.ok) {
    const err = data as { error?: { message?: string } } | null;
    throw new ApiError(
      response.status,
      err?.error?.message || `Unable to load deliveries (status ${response.status})`
    );
  }

  return data as MatchBallsResponse;
}

/**
 * Fetches only the most recent `tail` deliveries in ascending chronological order
 * for fast cold-start rendering without downloading obsolete historical cycles.
 * When `beforeSeq` is provided, bounds results to `seq <= beforeSeq` so the tail
 * matches the authoritative scoreboard snapshot watermark without race gaps.
 */
export async function fetchRecentMatchBallsTail(
  matchId: string,
  tail: number = DEFAULT_RECENT_BALLS_TAIL,
  beforeSeq: number | null = null
): Promise<MatchBallsResponse> {
  const safeTail = Math.max(1, Math.min(200, Math.floor(tail)));
  const params = new URLSearchParams({ tail: String(safeTail) });
  if (beforeSeq !== null && Number.isSafeInteger(beforeSeq) && beforeSeq >= 0) {
    params.set('beforeSeq', String(beforeSeq));
  }
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`
  );
  const data = await parseJsonSafe(response);

  if (!response.ok) {
    const err = data as { error?: { message?: string } } | null;
    throw new ApiError(
      response.status,
      err?.error?.message || `Unable to load recent deliveries (status ${response.status})`
    );
  }

  return data as MatchBallsResponse;
}
