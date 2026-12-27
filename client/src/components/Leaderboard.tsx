import { useCallback, useEffect, useState } from 'react';
import { fetchLeaderboard } from '../services/predictionApi';
import type { LeaderboardEntryData } from '../types/predictions';
import { LeaderboardEntry } from './LeaderboardEntry';

interface LeaderboardProps {
  matchId: string;
  currentUserId?: string | null;
  refreshSignal?: number;
}

export function Leaderboard({
  matchId,
  currentUserId = null,
  refreshSignal = 0
}: LeaderboardProps) {
  const [entries, setEntries] = useState<LeaderboardEntryData[]>([]);
  const [cycleId, setCycleId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchLeaderboard(matchId);
      setEntries(data.entries);
      setCycleId(data.cycleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leaderboard');
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void loadLeaderboard();
  }, [loadLeaderboard, refreshSignal]);

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="flex h-full flex-col rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="leaderboard-heading" className="text-lg font-semibold text-white">
            Leaderboard
          </h2>
          <p className="text-xs text-slate-400">
            Active cycle standings for <span className="font-mono text-slate-200">{matchId}</span>
          </p>
        </div>
        {cycleId !== null && (
          <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 tabular-nums">
            Cycle {cycleId}
          </span>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLeaderboard()}
            className="text-xs font-semibold underline hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <p className="mt-4 py-4 text-center text-sm text-slate-400">Loading standings...</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-6 text-center text-sm text-slate-400">
          No predictions scored or submitted for this cycle yet.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
          <table className="w-full border-collapse text-left tabular-nums">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-slate-400">
                <th scope="col" className="px-3 py-2.5">
                  Rank
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Fan
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Pts
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Exact
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Preds
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <LeaderboardEntry
                  key={entry.userId}
                  entry={entry}
                  isCurrentUser={currentUserId === entry.userId}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
