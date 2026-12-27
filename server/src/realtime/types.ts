import type WebSocket from 'ws';
import type {
  ExtraType,
  MatchScoreboardSnapshot,
  StoredBallRecord,
  WicketType
} from '../cricket/types';

export interface BallEvent {
  type: 'ball';
  seq: number;
  id: string;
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
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  createdAt: string;
  scoreboard?: MatchScoreboardSnapshot;
}

export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  cycleId: number;
}

export interface ChatBroadcastPayload {
  id: string;
  matchId: string;
  user: {
    id: string;
    name: string;
  };
  text: string;
  createdAt: string;
}

export interface ChatEvent {
  type: 'chat';
  message: ChatBroadcastPayload;
}

export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  ballId: string;
  ballSeq: number;
  text: string;
  status: 'GENERATED' | 'FALLBACK';
}

export type ConnectionMode = 'REPLAYING' | 'LIVE';

export interface ManagedConnection {
  id: string;
  socket: WebSocket;
  matchId: string;
  since: number;
  mode: ConnectionMode;
  lastSentSeq: number;
  buffer: BallEvent[];
  pendingLeaderboardCycleId: number | null;
  isAlive: boolean;
  closed: boolean;
}

export interface ParsedWsUpgradeParams {
  matchId: string;
  since: number;
}

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const NON_NEGATIVE_INT_PATTERN = /^\d+$/;

export function toBallEvent(
  ball: StoredBallRecord,
  scoreboard?: MatchScoreboardSnapshot
): BallEvent {
  // Serialize seq explicitly as a JSON-safe integer (guards against any future BigInt source).
  const seq = Number(ball.seq);
  if (!Number.isSafeInteger(seq) || seq < 0) {
    throw new Error(`Invalid ball sequence number: ${String(ball.seq)}`);
  }

  return {
    type: 'ball',
    seq,
    id: ball.id,
    matchId: ball.matchId,
    cycleId: ball.cycleId,
    innings: ball.innings,
    overNumber: ball.overNumber,
    deliveryNumber: ball.deliveryNumber,
    legalBallNumber: ball.legalBallNumber,
    striker: ball.striker,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    batterRuns: ball.batterRuns,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
    createdAt:
      ball.createdAt instanceof Date
        ? ball.createdAt.toISOString()
        : String(ball.createdAt),
    ...(scoreboard !== undefined ? { scoreboard } : {})
  };
}

export function validateWsUpgradeRequest(
  rawUrl: string | undefined
):
  | { ok: true; params: ParsedWsUpgradeParams }
  | { ok: false; statusCode: number; message: string } {
  if (!rawUrl) {
    return { ok: false, statusCode: 400, message: 'Missing request URL' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl, 'http://localhost');
  } catch {
    return { ok: false, statusCode: 400, message: 'Malformed WebSocket request URL' };
  }

  if (parsedUrl.pathname !== '/ws') {
    return { ok: false, statusCode: 404, message: 'WebSocket endpoint not found' };
  }

  const rawMatchId = parsedUrl.searchParams.get('matchId')?.trim() ?? '';
  if (!rawMatchId || !MATCH_ID_PATTERN.test(rawMatchId)) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Query parameter "matchId" is required and must be a valid match identifier'
    };
  }

  const rawSince = parsedUrl.searchParams.get('since');
  let since = 0;
  if (rawSince !== null) {
    const trimmedSince = rawSince.trim();
    if (!NON_NEGATIVE_INT_PATTERN.test(trimmedSince)) {
      return {
        ok: false,
        statusCode: 400,
        message: 'Query parameter "since" must be a non-negative safe integer'
      };
    }

    since = Number(trimmedSince);
    if (!Number.isSafeInteger(since) || since < 0) {
      return {
        ok: false,
        statusCode: 400,
        message: 'Query parameter "since" must be a non-negative safe integer'
      };
    }
  }

  return { ok: true, params: { matchId: rawMatchId, since } };
}
