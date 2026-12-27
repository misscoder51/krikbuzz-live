import { LEGAL_BALLS_PER_OVER } from './engine';
import {
  BatterStats,
  BowlerStats,
  InningsScorecard,
  MatchConfig,
  MatchScorecard,
  MatchScoreboardSnapshot,
  MatchStatus,
  StoredBallRecord
} from './types';

function roundToTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Formats legal balls using cricket over notation (base-6 tenths, not decimal).
 * Examples: 0 -> "0.0", 3 -> "0.3", 6 -> "1.0", 8 -> "1.2".
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / LEGAL_BALLS_PER_OVER);
  const remainderBalls = safeBalls % LEGAL_BALLS_PER_OVER;
  return `${completedOvers}.${remainderBalls}`;
}

/**
 * Calculates run rate as runs per 6 legal balls. Returns 0 when no legal balls bowled.
 */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return roundToTwoDecimals((runs * LEGAL_BALLS_PER_OVER) / legalBalls);
}

/**
 * Calculates required run rate for a chase.
 * - Returns 0 if the target has already been reached (runsRequired <= 0).
 * - Returns null if runs are still required but no legal balls remain.
 */
export function calculateRequiredRunRate(
  runsRequired: number,
  ballsRemaining: number
): number | null {
  if (runsRequired <= 0) {
    return 0;
  }
  if (ballsRemaining <= 0) {
    return null;
  }
  return roundToTwoDecimals((runsRequired * LEGAL_BALLS_PER_OVER) / ballsRemaining);
}

function formatDismissal(ball: StoredBallRecord): string {
  const type = ball.wicketType ?? 'OUT';
  if (type === 'RUN_OUT') {
    return 'run out';
  }
  if (type === 'BOWLED') {
    return `b ${ball.bowler}`;
  }
  if (type === 'LBW') {
    return `lbw b ${ball.bowler}`;
  }
  return `c & b ${ball.bowler}`;
}

/**
 * Derives a complete innings scorecard purely from persisted Ball records.
 */
export function buildInningsScorecard(
  balls: readonly StoredBallRecord[],
  innings: number,
  battingTeam: string,
  bowlingTeam: string,
  oversPerInnings: number,
  target: number | null
): InningsScorecard {
  const inningsBalls = [...balls]
    .filter((ball) => ball.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;

  const battersMap = new Map<string, BatterStats>();
  const bowlersMap = new Map<string, BowlerStats>();

  const ensureBatter = (name: string): BatterStats => {
    let entry = battersMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissal: null
      };
      battersMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlersMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0
      };
      bowlersMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of inningsBalls) {
    totalRuns += ball.totalRuns;
    if (ball.isLegal) {
      legalBalls += 1;
    }
    if (ball.isWicket) {
      wickets += 1;
    }

    const striker = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);

    // Wides do not count as a ball faced by the batter; legal balls and no-balls do.
    if (ball.extraType !== 'WIDE') {
      striker.ballsFaced += 1;
    }
    striker.runs += ball.batterRuns;
    if (ball.batterRuns === 4) {
      striker.fours += 1;
    } else if (ball.batterRuns === 6) {
      striker.sixes += 1;
    }

    if (ball.isWicket && ball.dismissedBatter) {
      const dismissed = ensureBatter(ball.dismissedBatter);
      dismissed.isOut = true;
      dismissed.dismissal = formatDismissal(ball);
    }

    const bowler = ensureBowler(ball.bowler);
    bowler.runsConceded += ball.totalRuns;
    if (ball.isLegal) {
      bowler.legalBalls += 1;
    }
    if (ball.extraType === 'WIDE') {
      bowler.wides += 1;
    } else if (ball.extraType === 'NO_BALL') {
      bowler.noBalls += 1;
    }
    // Run-outs are not credited as bowler wickets.
    if (ball.isWicket && ball.wicketType !== 'RUN_OUT') {
      bowler.wickets += 1;
    }
  }

  for (const bowler of bowlersMap.values()) {
    bowler.overs = formatOvers(bowler.legalBalls);
    bowler.economy = calculateRunRate(bowler.runsConceded, bowler.legalBalls);
  }

  const maxLegalBalls = oversPerInnings * LEGAL_BALLS_PER_OVER;
  const ballsRemaining =
    target !== null ? Math.max(0, maxLegalBalls - legalBalls) : null;
  const runsRequired =
    target !== null ? Math.max(0, target - totalRuns) : null;
  const requiredRunRate =
    target !== null && runsRequired !== null && ballsRemaining !== null
      ? calculateRequiredRunRate(runsRequired, ballsRemaining)
      : null;

  return {
    innings,
    battingTeam,
    bowlingTeam,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(totalRuns, legalBalls),
    target,
    runsRequired,
    ballsRemaining,
    requiredRunRate,
    batters: Array.from(battersMap.values()),
    bowlers: Array.from(bowlersMap.values())
  };
}

export interface MatchScorecardContext {
  matchId: string;
  cycleId: number;
  status: MatchStatus;
  currentInnings: number;
  currentStriker: string;
  currentNonStriker: string;
  currentBowler: string;
}

/**
 * Builds the full match scorecard for a cycle strictly from persisted balls.
 */
export function buildMatchScorecard(
  config: MatchConfig,
  context: MatchScorecardContext,
  cycleBalls: readonly StoredBallRecord[]
): MatchScorecard {
  const innings1 = buildInningsScorecard(
    cycleBalls,
    1,
    config.teamA.name,
    config.teamB.name,
    config.oversPerInnings,
    null
  );

  const hasInnings2 =
    context.currentInnings === 2 || cycleBalls.some((b) => b.innings === 2);
  const target = hasInnings2 ? innings1.totalRuns + 1 : null;

  const inningsList: InningsScorecard[] = [innings1];
  if (hasInnings2) {
    inningsList.push(
      buildInningsScorecard(
        cycleBalls,
        2,
        config.teamB.name,
        config.teamA.name,
        config.oversPerInnings,
        target
      )
    );
  }

  const active =
    inningsList.find((item) => item.innings === context.currentInnings) ??
    inningsList[inningsList.length - 1];

  let resultSummary: string | null = null;
  if (context.status === 'COMPLETED' && inningsList.length === 2) {
    const first = inningsList[0];
    const second = inningsList[1];
    if (second.totalRuns > first.totalRuns) {
      const wicketsRemaining = Math.max(0, 10 - second.wickets);
      resultSummary = `${second.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
    } else if (first.totalRuns > second.totalRuns) {
      const margin = first.totalRuns - second.totalRuns;
      resultSummary = `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
    } else {
      resultSummary = 'Match tied';
    }
  }

  return {
    matchId: context.matchId,
    cycleId: context.cycleId,
    status: context.status,
    currentInnings: active.innings,
    battingTeam: active.battingTeam,
    bowlingTeam: active.bowlingTeam,
    totalRuns: active.totalRuns,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    target: active.target,
    runsRequired: active.runsRequired,
    ballsRemaining: active.ballsRemaining,
    requiredRunRate: active.requiredRunRate,
    currentStriker: context.currentStriker,
    currentNonStriker: context.currentNonStriker,
    currentBowler: context.currentBowler,
    resultSummary,
    innings: inningsList
  };
}

/**
 * Builds the canonical MatchScoreboardSnapshot shared by both GET /api/matches
 * and post-commit WebSocket ball events so server and clients never diverge.
 */
export function buildMatchScoreboardSnapshot(
  config: MatchConfig,
  match: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversPerInnings: number;
    totalInnings: number;
    cycleId: number;
    currentInnings: number;
    currentStriker: string;
    currentNonStriker: string;
    currentBowler: string;
    status: MatchStatus;
  },
  cycleBalls: readonly StoredBallRecord[],
  watermarkSeq?: number
): MatchScoreboardSnapshot {
  const scorecard = buildMatchScorecard(
    config,
    {
      matchId: match.id,
      cycleId: match.cycleId,
      status: match.status,
      currentInnings: match.currentInnings,
      currentStriker: match.currentStriker,
      currentNonStriker: match.currentNonStriker,
      currentBowler: match.currentBowler
    },
    cycleBalls
  );

  const cycleMaxSeq =
    cycleBalls.length > 0
      ? cycleBalls.reduce((max, b) => {
          const s = Number(b.seq);
          return s > max ? s : max;
        }, 0)
      : 0;
  // Watermark reflects the highest committed ball seq for the match across ALL cycles,
  // while `scorecard` remains strictly scoped to the active cycle.
  const lastBallSeq =
    typeof watermarkSeq === 'number' && Number.isSafeInteger(watermarkSeq) && watermarkSeq > cycleMaxSeq
      ? watermarkSeq
      : cycleMaxSeq;

  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    oversPerInnings: match.oversPerInnings,
    totalInnings: match.totalInnings,
    cycleId: match.cycleId,
    currentInnings: scorecard.currentInnings,
    battingTeam: scorecard.battingTeam,
    bowlingTeam: scorecard.bowlingTeam,
    score: scorecard.totalRuns,
    wickets: scorecard.wickets,
    overs: scorecard.overs,
    legalBalls: scorecard.legalBalls,
    runRate: scorecard.runRate,
    target: scorecard.target,
    runsRequired: scorecard.runsRequired,
    ballsRemaining: scorecard.ballsRemaining,
    requiredRunRate: scorecard.requiredRunRate,
    status: match.status,
    currentStriker: match.currentStriker,
    currentNonStriker: match.currentNonStriker,
    currentBowler: match.currentBowler,
    resultSummary: scorecard.resultSummary,
    lastBallSeq,
    scorecard
  };
}
