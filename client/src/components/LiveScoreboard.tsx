import { useEffect, useState } from 'react';
import type { ConnectionState } from '../services/matchWebSocket';
import {
  formatDeliveryBadge,
  formatStrikeRate,
  getDisplayMatchState,
  type BatterStatsView,
  type BowlerStatsView,
  type InningsScorecardView,
  type MatchBallItem,
  type MatchListItem
} from '../types/match';

interface LiveScoreboardProps {
  match: MatchListItem | null;
  recentBalls: readonly MatchBallItem[];
  loading: boolean;
  error: string | null;
  connectionState: ConnectionState;
  lastBallSeq: number;
  onRetry: () => void;
}

function getBadgeClasses(variant: ReturnType<typeof formatDeliveryBadge>['variant']): string {
  switch (variant) {
    case 'wicket':
      return 'border-rose-500/60 bg-rose-500/20 text-rose-200';
    case 'six':
      return 'border-emerald-400/70 bg-emerald-500/25 text-emerald-100';
    case 'four':
      return 'border-teal-400/60 bg-teal-500/20 text-teal-100';
    case 'extra':
      return 'border-amber-500/50 bg-amber-500/15 text-amber-200';
    case 'run':
      return 'border-slate-600 bg-slate-800 text-slate-100';
    case 'dot':
    default:
      return 'border-slate-700 bg-slate-950 text-slate-400';
  }
}

function getStatusClasses(tone: ReturnType<typeof getDisplayMatchState>['tone']): string {
  switch (tone) {
    case 'live':
      return 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200';
    case 'break':
      return 'border-amber-500/50 bg-amber-500/15 text-amber-200';
    case 'complete':
      return 'border-sky-500/50 bg-sky-500/15 text-sky-200';
    case 'paused':
    default:
      return 'border-slate-600 bg-slate-800 text-slate-200';
  }
}

function findBatter(
  innings: InningsScorecardView | undefined,
  name: string
): BatterStatsView {
  const existing = innings?.batters.find((b) => b.name === name);
  if (existing) {
    return existing;
  }
  return { name, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, isOut: false, dismissal: null };
}

function findBowler(
  innings: InningsScorecardView | undefined,
  name: string
): BowlerStatsView {
  const existing = innings?.bowlers.find((b) => b.name === name);
  if (existing) {
    return existing;
  }
  return {
    name,
    legalBalls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    economy: 0
  };
}

export function LiveScoreboard({
  match,
  recentBalls,
  loading,
  error,
  connectionState,
  lastBallSeq,
  onRetry
}: LiveScoreboardProps) {
  const [selectedInnings, setSelectedInnings] = useState<number>(match?.currentInnings ?? 1);
  const [showFullScorecard, setShowFullScorecard] = useState(false);

  useEffect(() => {
    if (match) {
      setSelectedInnings(match.currentInnings);
    }
  }, [match?.currentInnings, match?.cycleId]);

  if (loading && !match) {
    return (
      <section
        id="scoreboard"
        aria-label="Live match scoreboard"
        aria-busy="true"
        className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-slate-950 p-6 shadow-2xl sm:p-8"
      >
        <div className="flex items-center justify-between">
          <div className="h-5 w-44 animate-pulse rounded bg-slate-800" />
          <div className="h-6 w-20 animate-pulse rounded-full bg-slate-800" />
        </div>
        <div className="mt-6 h-12 w-56 animate-pulse rounded bg-slate-800" />
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="h-16 animate-pulse rounded-xl bg-slate-800/70" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-800/70" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-800/70" />
        </div>
        <p className="mt-4 text-xs text-slate-400">Loading live match scoreboard...</p>
      </section>
    );
  }

  if (error && !match) {
    return (
      <section
        id="scoreboard"
        aria-label="Live match scoreboard"
        className="rounded-2xl border border-rose-500/40 bg-slate-900 p-6 shadow-xl sm:p-8"
      >
        <div role="alert" className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold text-white">Live Scoreboard Unavailable</h1>
            <p className="mt-1 text-sm text-rose-200">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border border-rose-400/50 bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-100 transition hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (!match) {
    return (
      <section
        id="scoreboard"
        aria-label="Live match scoreboard"
        className="rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl sm:p-8"
      >
        <h1 className="text-xl font-semibold text-white">No Active Match Found</h1>
        <p className="mt-2 text-sm text-slate-400">
          The live demo match is initializing. Check back in a moment or retry.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          Refresh
        </button>
      </section>
    );
  }

  const displayState = getDisplayMatchState(match);
  const inningsList = match.scorecard.innings;
  const activeInnings =
    inningsList.find((item) => item.innings === match.currentInnings) ??
    inningsList[inningsList.length - 1];
  const viewedInnings =
    inningsList.find((item) => item.innings === selectedInnings) ?? activeInnings;

  const strikerStats = findBatter(activeInnings, match.currentStriker);
  const nonStrikerStats = findBatter(activeInnings, match.currentNonStriker);
  const bowlerStats = findBowler(activeInnings, match.currentBowler);

  const cycleInningsBalls = recentBalls.filter(
    (ball) => ball.cycleId === match.cycleId && ball.innings === match.currentInnings
  );
  const lastBallInInnings = cycleInningsBalls[cycleInningsBalls.length - 1];
  const currentOverNumber = lastBallInInnings?.overNumber ?? 1;
  const currentOverBalls = cycleInningsBalls.filter(
    (ball) => ball.overNumber === currentOverNumber
  );
  const recentStrip = cycleInningsBalls.slice(-12);

  const isReconnecting =
    connectionState === 'RECONNECTING' || connectionState === 'DISCONNECTED' || connectionState === 'ERROR';

  return (
    <section
      id="scoreboard"
      aria-labelledby="live-scoreboard-heading"
      className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950/30 p-5 shadow-2xl sm:p-7"
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" aria-hidden="true" />

      {/* Header row */}
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${getStatusClasses(displayState.tone)}`}
            >
              {displayState.tone === 'live' && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              )}
              {displayState.label}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
              Innings {match.currentInnings} of {match.totalInnings}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-950/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
              Cycle {match.cycleId}
            </span>
          </div>
          <h1
            id="live-scoreboard-heading"
            className="mt-2.5 text-xl font-bold tracking-tight text-white sm:text-2xl lg:text-3xl"
          >
            {match.title}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400 sm:text-sm">
            {match.oversPerInnings}-over format · Match ID{' '}
            <span className="font-mono text-slate-300">{match.id}</span>
            {lastBallSeq > 0 && (
              <>
                {' · '}Synced through <span className="font-mono text-slate-300">seq #{lastBallSeq}</span>
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Refresh score
        </button>
      </div>

      {/* Inline reconnect / error alerts */}
      {isReconnecting && (
        <div
          role="status"
          className="relative mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
        >
          Live stream {connectionState === 'RECONNECTING' ? 'reconnecting' : 'offline'}. Scoreboard
          will replay missed balls automatically once connected.
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="relative mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200"
        >
          <span>Failed to refresh latest score: {error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="font-semibold underline hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary score & chase strip */}
      <div className="relative mt-6 grid gap-5 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-base font-semibold text-emerald-300 sm:text-lg">
              {match.battingTeam}
            </span>
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              vs {match.bowlingTeam}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-2 tabular-nums">
            <p className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl">
              {match.score}
              <span className="text-slate-400">/</span>
              {match.wickets}
            </p>
            <p className="text-lg font-medium text-slate-300 sm:text-xl">
              ({match.overs}{' '}
              <span className="text-sm text-slate-400">/ {match.oversPerInnings}.0 ov</span>)
            </p>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm tabular-nums">
            <p className="text-slate-300">
              <span className="text-xs uppercase tracking-wide text-slate-400">CRR </span>
              <span className="font-semibold text-white">{match.runRate.toFixed(2)}</span>
            </p>
            {match.target !== null && (
              <>
                <p className="text-slate-300">
                  <span className="text-xs uppercase tracking-wide text-slate-400">Target </span>
                  <span className="font-semibold text-teal-300">{match.target}</span>
                </p>
                <p className="text-slate-300">
                  <span className="text-xs uppercase tracking-wide text-slate-400">RRR </span>
                  <span className="font-semibold text-amber-300">
                    {match.requiredRunRate !== null ? match.requiredRunRate.toFixed(2) : '—'}
                  </span>
                </p>
              </>
            )}
          </div>

          {match.target !== null && match.runsRequired !== null && match.ballsRemaining !== null && !match.resultSummary && (
            <p className="mt-2.5 inline-flex items-center rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-1.5 text-xs font-medium text-teal-100 tabular-nums sm:text-sm">
              {match.runsRequired === 0
                ? `${match.battingTeam} reached the target!`
                : `${match.battingTeam} need ${match.runsRequired} run${match.runsRequired === 1 ? '' : 's'} from ${match.ballsRemaining} ball${match.ballsRemaining === 1 ? '' : 's'}`}
            </p>
          )}

          {match.resultSummary && (
            <p className="mt-2.5 inline-flex items-center rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 sm:text-sm">
              {match.resultSummary}
            </p>
          )}
        </div>

        {/* Innings-wise mini summary cards */}
        <div className="grid grid-cols-2 gap-3 lg:col-span-5">
          {inningsList.map((inn) => {
            const isCurrent = inn.innings === match.currentInnings;
            return (
              <div
                key={inn.innings}
                className={`rounded-xl border p-3.5 tabular-nums ${
                  isCurrent
                    ? 'border-emerald-500/40 bg-slate-950/80'
                    : 'border-slate-800 bg-slate-950/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wide text-slate-400">
                  <span>Innings {inn.innings}</span>
                  {isCurrent && <span className="font-semibold text-emerald-300">Active</span>}
                </div>
                <p className="mt-1 truncate text-sm font-semibold text-white">{inn.battingTeam}</p>
                <p className="mt-1 text-lg font-bold text-slate-100">
                  {inn.totalRuns}/{inn.wickets}{' '}
                  <span className="text-xs font-normal text-slate-400">({inn.overs})</span>
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">RR {inn.runRate.toFixed(2)}</p>
              </div>
            );
          })}
          {inningsList.length === 1 && (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/30 p-3.5">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">Innings 2</p>
              <p className="mt-1 truncate text-sm font-medium text-slate-300">{match.bowlingTeam}</p>
              <p className="mt-2 text-xs text-slate-500">Yet to bat</p>
            </div>
          )}
        </div>
      </div>

      {/* Active crease: batters & bowler */}
      <div className="relative mt-6 grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 tabular-nums">
          <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-400">
            Striker *
          </p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-semibold text-white">{strikerStats.name}</p>
            <p className="shrink-0 text-base font-bold text-white">
              {strikerStats.runs}{' '}
              <span className="text-xs font-normal text-slate-400">({strikerStats.ballsFaced})</span>
            </p>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            4s: {strikerStats.fours} · 6s: {strikerStats.sixes} · SR{' '}
            {formatStrikeRate(strikerStats.runs, strikerStats.ballsFaced)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 tabular-nums">
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Non-striker
          </p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-semibold text-slate-100">{nonStrikerStats.name}</p>
            <p className="shrink-0 text-base font-bold text-slate-100">
              {nonStrikerStats.runs}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({nonStrikerStats.ballsFaced})
              </span>
            </p>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            4s: {nonStrikerStats.fours} · 6s: {nonStrikerStats.sixes} · SR{' '}
            {formatStrikeRate(nonStrikerStats.runs, nonStrikerStats.ballsFaced)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 tabular-nums">
          <p className="text-[11px] font-medium uppercase tracking-wide text-teal-400">
            Current bowler
          </p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <p className="truncate text-sm font-semibold text-white">{bowlerStats.name}</p>
            <p className="shrink-0 text-base font-bold text-white">
              {bowlerStats.wickets}-{bowlerStats.runsConceded}{' '}
              <span className="text-xs font-normal text-slate-400">({bowlerStats.overs})</span>
            </p>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Econ {bowlerStats.economy.toFixed(2)}
            {(bowlerStats.wides > 0 || bowlerStats.noBalls > 0) &&
              ` · Wd ${bowlerStats.wides}, Nb ${bowlerStats.noBalls}`}
          </p>
        </div>
      </div>

      {/* Current over & recent deliveries strip */}
      <div className="relative mt-5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">
            {currentOverBalls.length > 0
              ? `Over ${currentOverNumber} · Recent deliveries`
              : 'Recent deliveries'}
          </p>
          <span className="text-[11px] text-slate-400">
            Wides (Wd) &amp; no-balls (Nb) do not count as legal balls
          </span>
        </div>

        {recentStrip.length === 0 ? (
          <p className="mt-2.5 text-xs text-slate-400">
            Waiting for the first delivery of Innings {match.currentInnings}...
          </p>
        ) : (
          <ol
            aria-label="Recent deliveries in current innings"
            className="mt-2.5 flex flex-wrap items-center gap-2"
          >
            {recentStrip.map((ball, index) => {
              const badge = formatDeliveryBadge(ball);
              const prevBall = index > 0 ? recentStrip[index - 1] : null;
              const isNewOverBreak = prevBall && prevBall.overNumber !== ball.overNumber;
              return (
                <li key={ball.id} className="flex items-center gap-2">
                  {isNewOverBreak && (
                    <span className="h-5 w-px bg-slate-700" aria-hidden="true" />
                  )}
                  <span
                    title={badge.title}
                    aria-label={badge.title}
                    className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-full border px-2 font-mono text-xs font-bold tabular-nums ${getBadgeClasses(badge.variant)}`}
                  >
                    {badge.short}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Expandable full innings-wise scorecard */}
      <div className="relative mt-4">
        <button
          type="button"
          aria-expanded={showFullScorecard}
          onClick={() => setShowFullScorecard((prev) => !prev)}
          className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-200 transition hover:border-slate-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <span>Full Innings Scorecard</span>
          <span className="text-emerald-300">{showFullScorecard ? 'Hide' : 'Show'}</span>
        </button>

        {showFullScorecard && viewedInnings && (
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Innings breakdown">
              {inningsList.map((inn) => (
                <button
                  key={inn.innings}
                  type="button"
                  role="tab"
                  aria-selected={viewedInnings.innings === inn.innings}
                  onClick={() => setSelectedInnings(inn.innings)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    viewedInnings.innings === inn.innings
                      ? 'bg-emerald-500 text-slate-950'
                      : 'border border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                  }`}
                >
                  Innings {inn.innings}: {inn.battingTeam} ({inn.totalRuns}/{inn.wickets})
                </button>
              ))}
            </div>

            <div className="mt-4 grid gap-5 lg:grid-cols-2">
              <div className="overflow-x-auto">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Batting — {viewedInnings.battingTeam}
                </h3>
                {viewedInnings.batters.length === 0 ? (
                  <p className="text-xs text-slate-400">No batting data yet.</p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wide text-slate-400">
                        <th scope="col" className="py-1.5 pr-2">Batter</th>
                        <th scope="col" className="px-2 py-1.5 text-right">R</th>
                        <th scope="col" className="px-2 py-1.5 text-right">B</th>
                        <th scope="col" className="px-2 py-1.5 text-right">4s</th>
                        <th scope="col" className="px-2 py-1.5 text-right">6s</th>
                        <th scope="col" className="py-1.5 pl-2 text-right">SR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewedInnings.batters.map((batter) => {
                        const isStriker =
                          viewedInnings.innings === match.currentInnings &&
                          batter.name === match.currentStriker;
                        return (
                          <tr key={batter.name} className="border-b border-slate-800/60 text-slate-200">
                            <td className="py-2 pr-2">
                              <span className="font-medium text-white">
                                {batter.name}
                                {isStriker ? ' *' : ''}
                              </span>
                              <span className="block text-[10px] text-slate-400">
                                {batter.isOut ? batter.dismissal ?? 'out' : 'not out'}
                              </span>
                            </td>
                            <td className="px-2 py-2 text-right font-semibold text-white">
                              {batter.runs}
                            </td>
                            <td className="px-2 py-2 text-right text-slate-300">
                              {batter.ballsFaced}
                            </td>
                            <td className="px-2 py-2 text-right text-slate-300">{batter.fours}</td>
                            <td className="px-2 py-2 text-right text-slate-300">{batter.sixes}</td>
                            <td className="py-2 pl-2 text-right text-slate-400">
                              {formatStrikeRate(batter.runs, batter.ballsFaced)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="overflow-x-auto">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Bowling — {viewedInnings.bowlingTeam}
                </h3>
                {viewedInnings.bowlers.length === 0 ? (
                  <p className="text-xs text-slate-400">No bowling data yet.</p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wide text-slate-400">
                        <th scope="col" className="py-1.5 pr-2">Bowler</th>
                        <th scope="col" className="px-2 py-1.5 text-right">O</th>
                        <th scope="col" className="px-2 py-1.5 text-right">R</th>
                        <th scope="col" className="px-2 py-1.5 text-right">W</th>
                        <th scope="col" className="py-1.5 pl-2 text-right">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {viewedInnings.bowlers.map((bowler) => (
                        <tr key={bowler.name} className="border-b border-slate-800/60 text-slate-200">
                          <td className="py-2 pr-2 font-medium text-white">
                            {bowler.name}
                            {(bowler.wides > 0 || bowler.noBalls > 0) && (
                              <span className="block text-[10px] font-normal text-slate-400">
                                Wd {bowler.wides} · Nb {bowler.noBalls}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-right text-slate-300">{bowler.overs}</td>
                          <td className="px-2 py-2 text-right text-slate-300">
                            {bowler.runsConceded}
                          </td>
                          <td className="px-2 py-2 text-right font-semibold text-emerald-300">
                            {bowler.wickets}
                          </td>
                          <td className="py-2 pl-2 text-right text-slate-400">
                            {bowler.economy.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
