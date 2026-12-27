export type MatchStatusValue = 'LIVE' | 'PAUSED' | 'COMPLETED' | string;

export interface BatterStatsView {
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStatsView {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface InningsScorecardView {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsRequired: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  batters: BatterStatsView[];
  bowlers: BowlerStatsView[];
}

export interface MatchScorecardView {
  matchId: string;
  cycleId: number;
  status: MatchStatusValue;
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsRequired: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  currentStriker: string;
  currentNonStriker: string;
  currentBowler: string;
  resultSummary: string | null;
  innings: InningsScorecardView[];
}

export interface MatchListItem {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  totalInnings: number;
  cycleId: number;
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  score: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  runsRequired: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  status: MatchStatusValue;
  currentStriker: string;
  currentNonStriker: string;
  currentBowler: string;
  resultSummary: string | null;
  lastBallSeq?: number;
  scorecard: MatchScorecardView;
}

export interface MatchesResponse {
  matches: MatchListItem[];
}

export interface MatchBallItem {
  id: string;
  seq: number;
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  deliveryNumber: number;
  legalBallNumber: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: 'WIDE' | 'NO_BALL' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null;
  dismissedBatter: string | null;
  createdAt: string;
}

export interface MatchBallsResponse {
  balls: MatchBallItem[];
}

export interface DisplayMatchState {
  label: 'LIVE' | 'Innings break' | 'Innings completed' | 'Match completed' | 'Paused';
  tone: 'live' | 'break' | 'complete' | 'paused';
}

/**
 * Maps backend match/scorecard state to an accurate human-readable status badge.
 * Never alters scoring rules — strictly reflects persisted backend state.
 */
export function getDisplayMatchState(match: MatchListItem): DisplayMatchState {
  if (match.status === 'COMPLETED') {
    return { label: 'Match completed', tone: 'complete' };
  }
  if (match.status === 'PAUSED') {
    return { label: 'Paused', tone: 'paused' };
  }

  const maxLegalBalls = match.oversPerInnings * 6;
  const inningsExhausted = match.legalBalls >= maxLegalBalls || match.wickets >= 10;

  if (inningsExhausted && match.currentInnings < match.totalInnings) {
    return { label: 'Innings break', tone: 'break' };
  }
  if (
    inningsExhausted ||
    (match.target !== null && match.score >= match.target)
  ) {
    return { label: 'Innings completed', tone: 'complete' };
  }

  return { label: 'LIVE', tone: 'live' };
}

export function formatStrikeRate(runs: number, ballsFaced: number): string {
  if (ballsFaced <= 0) {
    return '0.0';
  }
  return ((runs * 100) / ballsFaced).toFixed(1);
}

export interface DeliveryBadge {
  short: string;
  title: string;
  variant: 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';
}

export function formatDeliveryBadge(ball: MatchBallItem): DeliveryBadge {
  const overLabel = `${ball.overNumber}.${ball.deliveryNumber}`;

  if (ball.isWicket) {
    const suffix = ball.totalRuns > 0 ? `+${ball.totalRuns}` : '';
    const extraPrefix =
      ball.extraType === 'WIDE' ? 'Wd ' : ball.extraType === 'NO_BALL' ? 'Nb ' : '';
    return {
      short: `W${suffix}`,
      title: `Over ${overLabel}: ${extraPrefix}Wicket${ball.dismissedBatter ? ` (${ball.dismissedBatter})` : ''} — ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`,
      variant: 'wicket'
    };
  }

  if (ball.extraType === 'WIDE') {
    return {
      short: ball.totalRuns > 1 ? `Wd+${ball.totalRuns - 1}` : 'Wd',
      title: `Over ${overLabel}: Wide (${ball.totalRuns} total run${ball.totalRuns === 1 ? '' : 's'}, illegal delivery)`,
      variant: 'extra'
    };
  }

  if (ball.extraType === 'NO_BALL') {
    return {
      short: ball.batterRuns > 0 ? `Nb+${ball.batterRuns}` : 'Nb',
      title: `Over ${overLabel}: No-ball (${ball.batterRuns} batter, ${ball.extraRuns} extra — illegal delivery)`,
      variant: 'extra'
    };
  }

  if (ball.batterRuns === 6) {
    return {
      short: '6',
      title: `Over ${overLabel}: Six by ${ball.striker}`,
      variant: 'six'
    };
  }

  if (ball.batterRuns === 4) {
    return {
      short: '4',
      title: `Over ${overLabel}: Four by ${ball.striker}`,
      variant: 'four'
    };
  }

  if (ball.totalRuns === 0) {
    return {
      short: '0',
      title: `Over ${overLabel}: Dot ball by ${ball.bowler}`,
      variant: 'dot'
    };
  }

  return {
    short: String(ball.totalRuns),
    title: `Over ${overLabel}: ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} by ${ball.striker}`,
    variant: 'run'
  };
}

/**
 * Deduplicates ball records by permanent `seq` and sorts ascending.
 * Bounds history to the most recent items for lightweight UI rendering.
 */
export function mergeAndSortBalls(
  existing: readonly MatchBallItem[],
  incoming: readonly MatchBallItem[],
  maxItems = 120
): MatchBallItem[] {
  const bySeq = new Map<number, MatchBallItem>();
  for (const ball of existing) {
    bySeq.set(ball.seq, ball);
  }
  for (const ball of incoming) {
    bySeq.set(ball.seq, ball);
  }
  const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  if (sorted.length <= maxItems) {
    return sorted;
  }
  return sorted.slice(sorted.length - maxItems);
}
