import type { CommentaryHistoryResponse } from '../types/commentary';
import { ApiError } from './authApi';

export async function fetchCommentaryHistory(
  matchId: string,
  limit = 50,
  afterSeq?: number
): Promise<CommentaryHistoryResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (afterSeq !== undefined) {
    params.set('afterSeq', String(afterSeq));
  }
  const response = await fetch(
    `/api/matches/${encodeURIComponent(matchId)}/commentary?${params.toString()}`
  );
  if (!response.ok) {
    throw new ApiError(response.status, `Unable to load commentary (${response.status})`);
  }
  return (await response.json()) as CommentaryHistoryResponse;
}
