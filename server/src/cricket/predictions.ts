import { PredictionBucket } from '@prisma/client';
import type { MatchStatus, StoredBallRecord } from './types';

export type PredictionBucketLabel = '0-5' | '6-10' | '11+';

export const PREDICTION_BUCKETS: readonly PredictionBucketLabel[] = [
  '0-5',
  '6-10',
  '11+'
] as const;

export const EXACT_BUCKET_POINTS = 10;
export const ADJACENT_BUCKET_POINTS = 3;
export const MISS_BUCKET_POINTS = 0;

export function toPrismaBucket(label: PredictionBucketLabel): PredictionBucket {
  if (label === '0-5') return PredictionBucket.ZERO_TO_FIVE;
  if (label === '6-10') return PredictionBucket.SIX_TO_TEN;
  return PredictionBucket.ELEVEN_PLUS;
}

export function fromPrismaBucket(bucket: PredictionBucket): PredictionBucketLabel {
  if (bucket === PredictionBucket.ZERO_TO_FIVE) return '0-5';
  if (bucket === PredictionBucket.SIX_TO_TEN) return '6-10';
  return '11+';
}

/**
 * Classifies actual total runs in an over into the three official buckets:
 *   0–5  -> "0-5"
 *   6–10 -> "6-10"
 *   11+  -> "11+"
 */
export function classifyRunsBucket(totalRuns: number): PredictionBucketLabel {
  if (!Number.isFinite(totalRuns) || totalRuns < 0) {
    throw new Error(`Invalid over totalRuns: ${totalRuns}`);
  }
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Sums total runs across every persisted delivery in an over (including wides & no-balls).
 */
export function sumOverRuns(balls: readonly Pick<StoredBallRecord, 'totalRuns'>[]): number {
  return balls.reduce((sum, ball) => sum + ball.totalRuns, 0);
}

/**
 * Scores a prediction against actual over runs using the ordered buckets:
 *   0-5 -> 6-10 -> 11+
 * - Exact bucket:    10 points
 * - Adjacent bucket:  3 points
 * - Otherwise:        0 points
 */
export function calculatePredictionPoints(
  predicted: PredictionBucketLabel,
  actualRuns: number
): { actualBucket: PredictionBucketLabel; points: number } {
  const actualBucket = classifyRunsBucket(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return { actualBucket, points: EXACT_BUCKET_POINTS };
  }
  if (distance === 1) {
    return { actualBucket, points: ADJACENT_BUCKET_POINTS };
  }
  return { actualBucket, points: MISS_BUCKET_POINTS };
}

export interface OpenPredictionTarget {
  isOpen: boolean;
  cycleId: number;
  innings: number | null;
  over: number | null;
  reason: 'OPEN' | 'MATCH_COMPLETED' | 'INNINGS_FINAL_OVER_STARTED';
}

export interface PredictionTargetMatchState {
  cycleId: number;
  currentInnings: number;
  currentOver: number;
  oversPerInnings: number;
  status: MatchStatus;
}

/**
 * Central single source of truth for which over is currently open for predictions.
 * Uses BOTH persistent Match cursor state and committed Ball records:
 * - Before delivery 1 of an over: that over is unstarted and open.
 * - Once at least 1 delivery of the current over is committed: that over is permanently locked
 *   and the next unstarted over (currentOver + 1) opens, if within oversPerInnings.
 * - When the final over has started or the match cycle is COMPLETED: predictions are closed.
 */
export function getOpenPredictionTarget(
  match: PredictionTargetMatchState,
  activeCycleBalls: readonly Pick<StoredBallRecord, 'innings' | 'overNumber'>[]
): OpenPredictionTarget {
  if (match.status === 'COMPLETED') {
    return {
      isOpen: false,
      cycleId: match.cycleId,
      innings: null,
      over: null,
      reason: 'MATCH_COMPLETED'
    };
  }

  const currentOverStarted = activeCycleBalls.some(
    (ball) => ball.innings === match.currentInnings && ball.overNumber === match.currentOver
  );

  if (!currentOverStarted) {
    return {
      isOpen: true,
      cycleId: match.cycleId,
      innings: match.currentInnings,
      over: match.currentOver,
      reason: 'OPEN'
    };
  }

  const nextOver = match.currentOver + 1;
  if (nextOver <= match.oversPerInnings) {
    return {
      isOpen: true,
      cycleId: match.cycleId,
      innings: match.currentInnings,
      over: nextOver,
      reason: 'OPEN'
    };
  }

  return {
    isOpen: false,
    cycleId: match.cycleId,
    innings: match.currentInnings,
    over: null,
    reason: 'INNINGS_FINAL_OVER_STARTED'
  };
}
