import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchCommentaryHistory } from '../services/commentaryApi';
import { mergeAndSortCommentaries, type CommentaryEntry } from '../types/commentary';
import type { MatchBallItem } from '../types/match';
import { CommentaryItem } from './CommentaryItem';

interface CommentaryFeedProps {
  matchId: string;
  balls?: readonly MatchBallItem[];
  incomingCommentary?: CommentaryEntry | null;
  refreshSignal?: number;
}

export function CommentaryFeed({
  matchId,
  balls = [],
  incomingCommentary = null,
  refreshSignal = 0
}: CommentaryFeedProps) {
  const [entries, setEntries] = useState<CommentaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const hasAutoScrolledRef = useRef(false);

  const loadHistory = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchCommentaryHistory(matchId, 50);
      setEntries((prev) => mergeAndSortCommentaries(prev, data.commentaries));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Commentary temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshSignal]);

  useEffect(() => {
    if (!incomingCommentary) {
      return;
    }
    setEntries((prev) => mergeAndSortCommentaries(prev, [incomingCommentary]));
  }, [incomingCommentary]);

  // Keep the latest commentary immediately visible inside the scroll container on initial load,
  // and follow new entries when the user is already near the bottom.
  useEffect(() => {
    const list = listRef.current;
    if (!list || entries.length === 0) {
      return;
    }
    const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (!hasAutoScrolledRef.current || distanceFromBottom < 120) {
      list.scrollTop = list.scrollHeight;
      hasAutoScrolledRef.current = true;
    }
  }, [entries]);

  const ballsById = useMemo(() => {
    const map = new Map<string, MatchBallItem>();
    for (const ball of balls) {
      map.set(ball.id, ball);
    }
    return map;
  }, [balls]);

  const latestBallSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;
  const latestCommentarySeq = entries.length > 0 ? entries[entries.length - 1].ballSeq : 0;
  const hasPendingCommentary = latestBallSeq > latestCommentarySeq;

  return (
    <section
      aria-labelledby="commentary-feed-heading"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="commentary-feed-heading" className="text-lg font-semibold text-white">
            Ball-by-Ball Commentary
          </h2>
          <p className="text-xs text-slate-400">
            Source-labeled <span className="font-semibold text-emerald-300">GEMINI</span> or{' '}
            <span className="font-semibold text-amber-300">TEMPLATE</span> fallback commentary
          </p>
        </div>
        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 tabular-nums">
          {entries.length} {entries.length === 1 ? 'ball' : 'balls'}
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="font-semibold underline hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      )}

      {hasPendingCommentary && !loading && (
        <p
          role="status"
          className="mt-3 rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-1.5 text-xs text-teal-200"
        >
          Generating commentary for Ball #{latestBallSeq}... Live scoreboard is unaffected.
        </p>
      )}

      {loading ? (
        <p className="mt-4 py-6 text-center text-sm text-slate-400">Loading commentary...</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-6 text-center text-sm text-slate-400">
          Commentary will appear automatically in chronological order as deliveries are completed.
        </p>
      ) : (
        <ul
          ref={listRef}
          aria-label="Persisted ball-by-ball commentary"
          className="mt-4 max-h-[26rem] space-y-2 overflow-y-auto pr-1"
        >
          {entries.map((entry) => (
            <CommentaryItem
              key={entry.ballId}
              entry={entry}
              ball={ballsById.get(entry.ballId)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
