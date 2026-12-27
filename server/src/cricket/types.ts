export type ExtraType = 'WIDE' | 'NO_BALL';

export type WicketType = 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT';

export type MatchStatus = 'LIVE' | 'PAUSED' | 'COMPLETED';

export interface TeamConfig {
  name: string;
  battingOrder: readonly string[]; // 11 fictional players
  bowlers: readonly string[]; // Rotating bowling attack (1 over per bowler)
}

export interface MatchConfig {
  id: string;
  title: string;
  oversPerInnings: number;
  totalInnings: number;
  teamA: TeamConfig;
  teamB: TeamConfig;
}

export interface DeliveryEvent {
  batterRuns: number;
  extraType?: ExtraType | null;
  extraRuns?: number; // Defaults to 1 for WIDE / NO_BALL, 0 otherwise
  isWicket?: boolean;
  wicketType?: WicketType | null;
  dismissedEnd?: 'STRIKER' | 'NON_STRIKER';
}

export interface ComputedRuns {
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isLegal: boolean;
}

export interface BallDraft {
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number; // 1-based
  deliveryNumber: number; // 1-based (includes wides/no-balls)
  legalBallNumber: number | null; // 1..6 for legal deliveries, null for wides/no-balls
  striker: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
}

export interface StoredBallRecord extends BallDraft {
  id: string;
  seq: number;
  createdAt: Date;
}

export interface MatchEngineState {
  matchId: string;
  cycleId: number;
  innings: number; // 1 or 2
  overNumber: number; // 1-based
  legalBallsInOver: number; // 0..5
  deliveryIndex: number; // Total deliveries bowled in the current over (0-based cursor)
  scriptPosition: number; // 0-based index into current innings deterministic script
  totalRuns: number;
  wickets: number;
  legalBallsInInnings: number;
  target: number | null; // Set when innings 1 finishes (firstInningsTotal + 1)
  striker: string;
  nonStriker: string;
  bowler: string;
  nextBatterIndex: number; // Next unused index in current batting team's battingOrder (starts at 2)
  status: MatchStatus;
}

export interface ProcessedDelivery {
  ball: BallDraft;
  nextState: MatchEngineState;
  inningsEnded: boolean;
  matchEnded: boolean;
}

export interface BatterStats {
  name: string;
  runs: number;
  ballsFaced: number; // Legal deliveries + no-balls (wides excluded)
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number; // Excludes RUN_OUT
  wides: number;
  noBalls: number;
  economy: number;
}

export interface InningsScorecard {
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
  batters: BatterStats[];
  bowlers: BowlerStats[];
}

export interface MatchScorecard {
  matchId: string;
  cycleId: number;
  status: MatchStatus;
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
  innings: InningsScorecard[];
}

export interface MatchScoreboardSnapshot {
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
  status: string;
  currentStriker: string;
  currentNonStriker: string;
  currentBowler: string;
  resultSummary: string | null;
  lastBallSeq: number;
  scorecard: MatchScorecard;
}
