export interface CommentaryEntry {
  ballId: string;
  ballSeq: number;
  text: string;
  status: 'GENERATED' | 'FALLBACK';
}

export interface CommentaryHistoryResponse {
  commentaries: CommentaryEntry[];
  hasMore: boolean;
}

/**
 * Deduplicates commentary records by `ballId` and sorts ascending by `ballSeq`.
 */
export function mergeAndSortCommentaries(
  existing: readonly CommentaryEntry[],
  incoming: readonly CommentaryEntry[]
): CommentaryEntry[] {
  const byBallId = new Map<string, CommentaryEntry>();
  for (const item of existing) {
    byBallId.set(item.ballId, item);
  }
  for (const item of incoming) {
    byBallId.set(item.ballId, item);
  }
  return Array.from(byBallId.values()).sort((a, b) => a.ballSeq - b.ballSeq);
}
