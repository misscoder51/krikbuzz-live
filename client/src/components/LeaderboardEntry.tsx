import type { LeaderboardEntryData } from '../types/predictions';

interface LeaderboardEntryProps {
  entry: LeaderboardEntryData;
  isCurrentUser?: boolean;
}

export function LeaderboardEntry({ entry, isCurrentUser = false }: LeaderboardEntryProps) {
  return (
    <tr
      className={`border-t border-slate-800/80 text-sm ${
        isCurrentUser ? 'bg-emerald-500/10 text-white' : 'text-slate-200'
      }`}
    >
      <td className="px-3 py-2.5 font-mono text-xs text-slate-400">#{entry.rank}</td>
      <td className="px-3 py-2.5 font-medium">
        {entry.displayName}
        {isCurrentUser && (
          <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-300">
            You
          </span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right font-semibold text-emerald-300">
        {entry.totalPoints}
      </td>
      <td className="px-3 py-2.5 text-right text-slate-300">{entry.correctPredictions}</td>
      <td className="px-3 py-2.5 text-right text-slate-400">{entry.predictionCount}</td>
    </tr>
  );
}
