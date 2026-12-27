import { Prisma } from '@prisma/client';
import { getPrisma } from '../config/prisma';
import {
  DEMO_DELIVERY_INTERVAL_MS,
  DEMO_MATCH_CONFIG,
  DEMO_MATCH_ID
} from '../cricket/demoConfig';
import { buildMatchScoreboardSnapshot } from '../cricket/scorecard';
import { MatchConfig, MatchScoreboardSnapshot, StoredBallRecord } from '../cricket/types';
import { AppError } from '../utils/errors';
import { ensureDemoSimulatorRunning } from './simulator.service';

export type MatchListItem = MatchScoreboardSnapshot;

export const DEFAULT_BALL_TAIL_LIMIT = 30;
export const MAX_BALL_TAIL_LIMIT = 200;

export interface SimulateMatchResponse {
  matchId: string;
  status: string;
  simulatorRunning: boolean;
  alreadyRunning: boolean;
  deliveryIntervalMs: number;
  cycleId: number;
}

function getConfigForMatch(match: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  totalInnings: number;
}): MatchConfig {
  if (match.id === DEMO_MATCH_ID) {
    return DEMO_MATCH_CONFIG;
  }

  return {
    id: match.id,
    title: match.title,
    oversPerInnings: match.oversPerInnings,
    totalInnings: match.totalInnings,
    teamA: { name: match.teamA, battingOrder: [], bowlers: [] },
    teamB: { name: match.teamB, battingOrder: [], bowlers: [] }
  };
}

export async function listMatches(): Promise<{ matches: MatchListItem[] }> {
  const prisma = getPrisma();

  // Execute reads inside a single RepeatableRead snapshot so the active-cycle scoreboard
  // and cross-cycle `lastBallSeq` watermark cannot observe inconsistent commits.
  return prisma.$transaction(
    async (tx) => {
      const matches = await tx.match.findMany({
        orderBy: { createdAt: 'asc' }
      });

      const items: MatchListItem[] = [];

      for (const match of matches) {
        const cycleBallsRaw = await tx.ball.findMany({
          where: {
            matchId: match.id,
            cycleId: match.cycleId
          },
          orderBy: { seq: 'asc' }
        });

        const cycleBalls: StoredBallRecord[] = cycleBallsRaw.map((ball) => ({
          ...ball
        }));

        // If the active cycle has no deliveries yet (e.g., manual cycle bump or fixture),
        // resolve the true watermark across ALL historical cycles for this match.
        // When `cycleBalls` is non-empty, its max seq already equals the match-wide max
        // because Ball.seq increases monotonically across cycles.
        let watermarkSeq = 0;
        if (cycleBalls.length === 0) {
          const latestAnyCycle = await tx.ball.findMany({
            where: { matchId: match.id },
            orderBy: { seq: 'desc' },
            take: 1,
            select: { seq: true }
          });
          watermarkSeq = latestAnyCycle.length > 0 ? Number(latestAnyCycle[0].seq) : 0;
        }

        const config = getConfigForMatch(match);
        items.push(buildMatchScoreboardSnapshot(config, match, cycleBalls, watermarkSeq));
      }

      return { matches: items };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
  );
}

function mapSerializedBall(ball: {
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
  createdAt: Date;
}): StoredBallRecord {
  return {
    id: ball.id,
    seq: Number(ball.seq),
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
    createdAt: ball.createdAt
  };
}

export async function getBallsSince(
  matchId: string,
  since: number
): Promise<{ balls: StoredBallRecord[] }> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  const rows = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since }
    },
    orderBy: { seq: 'asc' }
  });

  return {
    balls: rows.map(mapSerializedBall)
  };
}

/**
 * Returns only the newest `tail` persisted balls for a match in chronological ascending order.
 * When `beforeSeq` is supplied, restricts results strictly to `seq <= beforeSeq` so the tail
 * matches an authoritative scoreboard snapshot watermark without race gaps.
 */
export async function getRecentBallsTail(
  matchId: string,
  tail: number,
  beforeSeq: number | null = null
): Promise<{ balls: StoredBallRecord[] }> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  const rows = await prisma.ball.findMany({
    where: {
      matchId,
      ...(beforeSeq !== null ? { seq: { lte: beforeSeq } } : {})
    },
    orderBy: { seq: 'desc' },
    take: tail
  });

  return {
    balls: rows.reverse().map(mapSerializedBall)
  };
}

export function parseBeforeSeqParam(rawBeforeSeq: unknown): number | null {
  if (rawBeforeSeq === undefined) {
    return null;
  }

  if (typeof rawBeforeSeq !== 'string') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "beforeSeq" must be a non-negative integer'
    );
  }

  const trimmed = rawBeforeSeq.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "beforeSeq" must be a non-negative integer'
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "beforeSeq" must be a safe non-negative integer'
    );
  }

  return parsed;
}

export function parseTailParam(rawTail: unknown): number {
  if (typeof rawTail !== 'string') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "tail" must be an integer between 1 and ${MAX_BALL_TAIL_LIMIT}`
    );
  }

  const trimmed = rawTail.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "tail" must be an integer between 1 and ${MAX_BALL_TAIL_LIMIT}`
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_BALL_TAIL_LIMIT) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Query parameter "tail" must be an integer between 1 and ${MAX_BALL_TAIL_LIMIT}`
    );
  }

  return parsed;
}

export function parseSinceParam(rawSince: unknown): number {
  if (rawSince === undefined) {
    return 0;
  }

  if (typeof rawSince !== 'string') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" must be a non-negative integer'
    );
  }

  const trimmed = rawSince.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" must be a non-negative integer'
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Query parameter "since" must be a safe non-negative integer'
    );
  }

  return parsed;
}

export async function ensureMatchSimulation(matchId: string): Promise<SimulateMatchResponse> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, status: true, cycleId: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  if (matchId !== DEMO_MATCH_ID) {
    throw new AppError(
      400,
      'UNSUPPORTED_SIMULATION',
      `Automated simulation is only configured for match "${DEMO_MATCH_ID}"`
    );
  }

  const result = await ensureDemoSimulatorRunning();

  return {
    matchId: match.id,
    status: match.status,
    simulatorRunning: true,
    alreadyRunning: result.alreadyRunning,
    deliveryIntervalMs: DEMO_DELIVERY_INTERVAL_MS,
    cycleId: match.cycleId
  };
}
