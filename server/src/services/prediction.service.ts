import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../config/prisma';
import { LEGAL_BALLS_PER_OVER } from '../cricket/engine';
import {
  calculatePredictionPoints,
  EXACT_BUCKET_POINTS,
  fromPrismaBucket,
  getOpenPredictionTarget,
  sumOverRuns,
  toPrismaBucket,
  type OpenPredictionTarget,
  type PredictionBucketLabel
} from '../cricket/predictions';
import { AppError } from '../utils/errors';

export const createPredictionSchema = z.object({
  innings: z.number().int().min(1, 'Innings must be a positive integer').max(2, 'Innings must be 1 or 2'),
  over: z.number().int().min(1, 'Over must be a positive integer'),
  bucket: z.enum(['0-5', '6-10', '11+'], {
    errorMap: () => ({ message: 'Bucket must be one of "0-5", "6-10", or "11+"' })
  })
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

export interface PredictionView {
  id: string;
  matchId: string;
  cycleId: number;
  innings: number;
  over: number;
  bucket: PredictionBucketLabel;
  status: 'PENDING' | 'SCORED';
  points: number;
  actualRuns: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface MatchPredictionsSnapshot {
  matchId: string;
  cycleId: number;
  openTarget: OpenPredictionTarget;
  predictions: PredictionView[];
}

export interface ScoreOverResult {
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  actualRuns: number;
  actualBucket: PredictionBucketLabel | null;
  scoredCount: number;
}

export interface LeaderboardEntryItem {
  rank: number;
  userId: string;
  displayName: string;
  totalPoints: number;
  correctPredictions: number;
  predictionCount: number;
}

export interface MatchLeaderboardResponse {
  matchId: string;
  cycleId: number;
  entries: LeaderboardEntryItem[];
}

function toPredictionView(row: {
  id: string;
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  bucket: Parameters<typeof fromPrismaBucket>[0];
  points: number;
  actualRuns: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}): PredictionView {
  return {
    id: row.id,
    matchId: row.matchId,
    cycleId: row.cycleId,
    innings: row.innings,
    over: row.overNumber,
    bucket: fromPrismaBucket(row.bucket),
    status: row.scoredAt ? 'SCORED' : 'PENDING',
    points: row.points,
    actualRuns: row.actualRuns,
    scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString()
  };
}

/**
 * Acquires a PostgreSQL row-level exclusive lock on the Match row inside an active transaction.
 * Both prediction submission and the simulator's delivery commit acquire this exact lock
 * first so prediction locking and over-start are strictly serialized with zero deadlocks.
 */
export async function lockMatchRow(
  tx: Prisma.TransactionClient,
  matchId: string
): Promise<boolean> {
  if (typeof tx.$queryRaw !== 'function') {
    return true;
  }
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "matches" WHERE "id" = ${matchId} FOR UPDATE
  `;
  return locked.length > 0;
}

/**
 * Optional synchronization hook used strictly by deterministic concurrency tests.
 * Does not alter production transaction semantics when omitted.
 */
export interface PredictionTxHooks {
  afterLockAcquired?: () => Promise<void>;
}

/**
 * Submits a fan prediction for the single next unstarted over using atomic row locking.
 */
export async function submitPrediction(
  matchId: string,
  userId: string,
  input: CreatePredictionInput,
  hooks?: PredictionTxHooks
): Promise<PredictionView> {
  const prisma = getPrisma();

  try {
    return await prisma.$transaction(async (tx) => {
      // 1. Acquire PostgreSQL SELECT ... FOR UPDATE row lock on Match BEFORE reading state.
      const exists = await lockMatchRow(tx, matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
      }

      if (hooks?.afterLockAcquired) {
        await hooks.afterLockAcquired();
      }

      const match = await tx.match.findUnique({
        where: { id: matchId }
      });

      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
      }

      if (input.over > match.oversPerInnings) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Over must be between 1 and ${match.oversPerInnings}`
        );
      }

      if (input.innings > match.totalInnings) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Innings must be between 1 and ${match.totalInnings}`
        );
      }

      const activeCycleBalls = await tx.ball.findMany({
        where: {
          matchId,
          cycleId: match.cycleId
        },
        select: {
          innings: true,
          overNumber: true
        }
      });

      const openTarget = getOpenPredictionTarget(match, activeCycleBalls);

      if (!openTarget.isOpen) {
        throw new AppError(
          409,
          'OVER_LOCKED',
          'No unstarted over is currently open for predictions'
        );
      }

      if (input.innings !== openTarget.innings || input.over !== openTarget.over) {
        throw new AppError(
          409,
          'OVER_LOCKED',
          `Only innings ${openTarget.innings} over ${openTarget.over} is currently open for predictions`
        );
      }

      // Double-check the requested over has zero committed deliveries.
      const startedDeliveryCount = activeCycleBalls.filter(
        (b) => b.innings === input.innings && b.overNumber === input.over
      ).length;

      if (startedDeliveryCount > 0) {
        throw new AppError(
          409,
          'OVER_LOCKED',
          `Innings ${input.innings} over ${input.over} has already started and is locked`
        );
      }

      const created = await tx.prediction.create({
        data: {
          matchId,
          userId,
          cycleId: match.cycleId,
          innings: input.innings,
          overNumber: input.over,
          bucket: toPrismaBucket(input.bucket)
        }
      });

      return toPredictionView(created);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError(
        409,
        'DUPLICATE_PREDICTION',
        'You have already submitted a prediction for this over'
      );
    }
    throw error;
  }
}

/**
 * Returns the authenticated user's predictions for the active cycle along with the
 * authoritative currently open prediction target.
 */
export async function getUserMatchPredictions(
  matchId: string,
  userId: string
): Promise<MatchPredictionsSnapshot> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  const [activeCycleBalls, userPredictions] = await Promise.all([
    prisma.ball.findMany({
      where: { matchId, cycleId: match.cycleId },
      select: { innings: true, overNumber: true }
    }),
    prisma.prediction.findMany({
      where: { matchId, cycleId: match.cycleId, userId },
      orderBy: [{ innings: 'asc' }, { overNumber: 'asc' }]
    })
  ]);

  return {
    matchId,
    cycleId: match.cycleId,
    openTarget: getOpenPredictionTarget(match, activeCycleBalls),
    predictions: userPredictions.map(toPredictionView)
  };
}

/**
 * Idempotently scores all unscored predictions for a completed over using persisted Ball rows.
 * Safe to invoke multiple times concurrently: uses conditional `WHERE id = ? AND scoredAt IS NULL`.
 */
export async function scoreCompletedOver(
  matchId: string,
  cycleId: number,
  innings: number,
  overNumber: number
): Promise<ScoreOverResult> {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const overBalls = await tx.ball.findMany({
      where: { matchId, cycleId, innings, overNumber },
      select: { totalRuns: true }
    });

    if (overBalls.length === 0) {
      return {
        matchId,
        cycleId,
        innings,
        overNumber,
        actualRuns: 0,
        actualBucket: null,
        scoredCount: 0
      };
    }

    const actualRuns = sumOverRuns(overBalls);

    const unscored = await tx.prediction.findMany({
      where: {
        matchId,
        cycleId,
        innings,
        overNumber,
        scoredAt: null
      },
      select: {
        id: true,
        bucket: true
      }
    });

    if (unscored.length === 0) {
      const { actualBucket } = calculatePredictionPoints('0-5', actualRuns);
      return {
        matchId,
        cycleId,
        innings,
        overNumber,
        actualRuns,
        actualBucket,
        scoredCount: 0
      };
    }

    const scoredAt = new Date();
    let scoredCount = 0;
    let actualBucket: PredictionBucketLabel | null = null;

    for (const prediction of unscored) {
      const outcome = calculatePredictionPoints(fromPrismaBucket(prediction.bucket), actualRuns);
      actualBucket = outcome.actualBucket;

      // Conditional update ensures points can NEVER be awarded twice even under concurrent calls.
      const updated = await tx.prediction.updateMany({
        where: {
          id: prediction.id,
          scoredAt: null
        },
        data: {
          actualRuns,
          points: outcome.points,
          scoredAt
        }
      });

      scoredCount += updated.count;
    }

    return {
      matchId,
      cycleId,
      innings,
      overNumber,
      actualRuns,
      actualBucket,
      scoredCount
    };
  });
}

/**
 * Recovers any completed overs that still have unscored predictions (e.g. after a transient DB error
 * or crash between ball commit and post-commit scoring).
 */
export async function recoverUnscoredCompletedOvers(matchId: string): Promise<ScoreOverResult[]> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, cycleId: true, currentInnings: true, currentOver: true, status: true }
  });

  if (!match) {
    return [];
  }

  const pendingPredictions = await prisma.prediction.findMany({
    where: { matchId, scoredAt: null },
    select: { cycleId: true, innings: true, overNumber: true },
    distinct: ['cycleId', 'innings', 'overNumber']
  });

  const results: ScoreOverResult[] = [];

  for (const target of pendingPredictions) {
    const isPastCycle = target.cycleId < match.cycleId;
    const isPastInnings =
      target.cycleId === match.cycleId && target.innings < match.currentInnings;
    const isPastOver =
      target.cycleId === match.cycleId &&
      target.innings === match.currentInnings &&
      target.overNumber < match.currentOver;
    const isMatchCompleted = target.cycleId === match.cycleId && match.status === 'COMPLETED';

    let readyToScore = isPastCycle || isPastInnings || isPastOver || isMatchCompleted;

    if (!readyToScore) {
      const legalCount = await prisma.ball.count({
        where: {
          matchId,
          cycleId: target.cycleId,
          innings: target.innings,
          overNumber: target.overNumber,
          isLegal: true
        }
      });
      readyToScore = legalCount >= LEGAL_BALLS_PER_OVER;
    }

    if (readyToScore) {
      const scored = await scoreCompletedOver(
        matchId,
        target.cycleId,
        target.innings,
        target.overNumber
      );
      results.push(scored);
    }
  }

  return results;
}

/**
 * Computes the deterministic leaderboard for the active match cycle strictly from persisted predictions.
 * Tie-breaking:
 *   1. Higher total points
 *   2. More exact predictions (points === 10)
 *   3. Ascending userId (stable deterministic tie-break)
 */
export async function getMatchLeaderboard(matchId: string): Promise<MatchLeaderboardResponse> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, cycleId: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  const predictions = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleId: match.cycleId
    },
    select: {
      userId: true,
      points: true,
      user: {
        select: {
          name: true
        }
      }
    }
  });

  const statsByUser = new Map<
    string,
    {
      userId: string;
      displayName: string;
      totalPoints: number;
      correctPredictions: number;
      predictionCount: number;
    }
  >();

  for (const row of predictions) {
    let entry = statsByUser.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        displayName: row.user.name,
        totalPoints: 0,
        correctPredictions: 0,
        predictionCount: 0
      };
      statsByUser.set(row.userId, entry);
    }

    entry.totalPoints += row.points;
    entry.predictionCount += 1;
    if (row.points === EXACT_BUCKET_POINTS) {
      entry.correctPredictions += 1;
    }
  }

  const sorted = Array.from(statsByUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) {
      return b.totalPoints - a.totalPoints;
    }
    if (b.correctPredictions !== a.correctPredictions) {
      return b.correctPredictions - a.correctPredictions;
    }
    return a.userId.localeCompare(b.userId);
  });

  const entries: LeaderboardEntryItem[] = sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry
  }));

  return {
    matchId: match.id,
    cycleId: match.cycleId,
    entries
  };
}
