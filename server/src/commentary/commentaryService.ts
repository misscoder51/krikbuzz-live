import { CommentarySource, CommentaryStatus } from '@prisma/client';
import { classifyGeminiError } from '../ai/errors';
import { getGeminiCoordinator } from '../ai/geminiCoordinator';
import { getEnv } from '../config/env';
import { getPrisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import {
  generateGeminiCommentary,
  type CommentaryGeneratorConfig
} from './commentaryGenerator';
import { isNotableDeliveryForGemini } from './eligibility';
import { generateFallbackCommentary } from './fallbackCommentary';
import type {
  CommentaryBallFacts,
  CommentaryHistoryResponse,
  CommentaryView
} from './types';

export const DEFAULT_COMMENTARY_HISTORY_LIMIT = 50;
export const MAX_COMMENTARY_HISTORY_LIMIT = 100;

let onCommentaryFinalized: ((view: CommentaryView) => void) | null = null;

export function setCommentaryBroadcastListener(
  listener: ((view: CommentaryView) => void) | null
): void {
  onCommentaryFinalized = listener;
}

function classifyErrorCode(error: unknown): string {
  return classifyGeminiError(error).category;
}

const NON_RETRYABLE_COMMENTARY_ERRORS = new Set([
  'RATE_LIMIT_RPM',
  'RATE_LIMIT_RPD',
  'BUDGET_EXHAUSTED',
  'COOLDOWN_ACTIVE',
  'AUTH_ERROR',
  'MISSING_API_KEY'
]);

export interface ProcessNextOptions {
  generatorConfig?: CommentaryGeneratorConfig;
  maxAttempts?: number;
  staleLeaseMs?: number;
}

export interface ProcessNextResult {
  processed: boolean;
  commentary?: CommentaryView;
  requeued?: boolean;
}

/**
 * Claims and processes at most one pending (or stale PROCESSING) commentary job
 * in ascending ballSeq order using conditional DB state transitions so duplicate
 * processing is prevented.
 */
export async function processNextCommentaryJob(
  options: ProcessNextOptions = {}
): Promise<ProcessNextResult> {
  const prisma = getPrisma();
  const env = getEnv();
  const maxAttempts = options.maxAttempts ?? env.COMMENTARY_MAX_ATTEMPTS;
  const staleLeaseMs = options.staleLeaseMs ?? env.COMMENTARY_STALE_LEASE_MS;
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - staleLeaseMs);

  const candidate = await prisma.commentary.findFirst({
    where: {
      OR: [
        { status: CommentaryStatus.PENDING },
        { status: CommentaryStatus.PROCESSING, claimedAt: { lt: staleCutoff } }
      ]
    },
    orderBy: [{ ballSeq: 'asc' }, { createdAt: 'asc' }],
    include: {
      ball: true
    }
  });

  if (!candidate) {
    return { processed: false };
  }

  // Conditional claim prevents two workers/ticks from processing the same job simultaneously.
  const claimed = await prisma.commentary.updateMany({
    where: {
      id: candidate.id,
      OR: [
        { status: CommentaryStatus.PENDING },
        { status: CommentaryStatus.PROCESSING, claimedAt: { lt: staleCutoff } }
      ]
    },
    data: {
      status: CommentaryStatus.PROCESSING,
      claimedAt: now,
      attempts: { increment: 1 }
    }
  });

  if (claimed.count === 0) {
    return { processed: false };
  }

  const attemptNumber = candidate.attempts + 1;
  const facts: CommentaryBallFacts = {
    striker: candidate.ball.striker,
    nonStriker: candidate.ball.nonStriker,
    bowler: candidate.ball.bowler,
    batterRuns: candidate.ball.batterRuns,
    extraRuns: candidate.ball.extraRuns,
    totalRuns: candidate.ball.totalRuns,
    extraType: candidate.ball.extraType,
    isLegal: candidate.ball.isLegal,
    isWicket: candidate.ball.isWicket,
    wicketType: candidate.ball.wicketType,
    dismissedBatter: candidate.ball.dismissedBatter,
    overNumber: candidate.ball.overNumber,
    deliveryNumber: candidate.ball.deliveryNumber
  };

  const hasInjectedGenerator = Boolean(options.generatorConfig?.generateContent);
  const hasApiKey = Boolean(options.generatorConfig?.apiKey ?? env.GEMINI_API_KEY);
  const isNotable = isNotableDeliveryForGemini(facts, {
    innings: candidate.ball.innings,
    overNumber: candidate.ball.overNumber,
    deliveryNumber: candidate.ball.deliveryNumber,
    legalBallNumber: candidate.ball.legalBallNumber
  });

  let finalText: string | null = null;
  let finalStatus: CommentaryStatus = CommentaryStatus.FALLBACK;
  let finalSource: CommentarySource = CommentarySource.TEMPLATE;
  let errorCode: string | null = null;

  // Ordinary deliveries immediately receive deterministic TEMPLATE commentary (0 Gemini calls).
  // Only notable events (wickets, 4s, 6s, end-of-over, innings transition) request Gemini quota.
  if (isNotable && (hasInjectedGenerator || hasApiKey)) {
    try {
      finalText = await generateGeminiCommentary(facts, options.generatorConfig);
      finalStatus = CommentaryStatus.GENERATED;
      finalSource = CommentarySource.GEMINI;
    } catch (error) {
      errorCode = classifyErrorCode(error);
      console.warn(
        `[commentary] ballSeq=${candidate.ballSeq} attempt=${attemptNumber}/${maxAttempts} category=${errorCode} -> fallback`
      );

      // Quota/429/cooldown/auth errors fall back immediately to TEMPLATE — never retry-storm or stall PENDING.
      if (attemptNumber < maxAttempts && !NON_RETRYABLE_COMMENTARY_ERRORS.has(errorCode)) {
        await prisma.commentary.updateMany({
          where: { id: candidate.id, status: CommentaryStatus.PROCESSING },
          data: {
            status: CommentaryStatus.PENDING,
            claimedAt: null,
            lastErrorCode: errorCode
          }
        });
        return { processed: false, requeued: true };
      }
    }
  } else if (isNotable && !hasApiKey && !hasInjectedGenerator) {
    errorCode = 'MISSING_API_KEY';
  }

  if (finalText === null) {
    finalText = generateFallbackCommentary(facts);
    finalStatus = CommentaryStatus.FALLBACK;
    finalSource = CommentarySource.TEMPLATE;
  }

  getGeminiCoordinator().recordCommentarySource(
    finalSource === CommentarySource.GEMINI ? 'GEMINI' : 'TEMPLATE'
  );

  const completedAt = new Date();
  const updated = await prisma.commentary.updateMany({
    where: {
      id: candidate.id,
      status: CommentaryStatus.PROCESSING
    },
    data: {
      text: finalText,
      status: finalStatus,
      generationSource: finalSource,
      lastErrorCode: errorCode,
      claimedAt: null,
      generatedAt: completedAt
    }
  });

  if (updated.count === 0) {
    return { processed: false };
  }

  const view: CommentaryView = {
    ballId: candidate.ballId,
    ballSeq: candidate.ballSeq,
    matchId: candidate.matchId,
    text: finalText,
    status: finalStatus === CommentaryStatus.GENERATED ? 'GENERATED' : 'FALLBACK',
    generationSource: finalSource === CommentarySource.GEMINI ? 'GEMINI' : 'TEMPLATE',
    generatedAt: completedAt.toISOString()
  };

  if (onCommentaryFinalized) {
    try {
      onCommentaryFinalized(view);
    } catch (broadcastError) {
      console.error(
        '[commentary] Post-commit broadcast listener failed:',
        broadcastError instanceof Error ? broadcastError.message : broadcastError
      );
    }
  }

  return { processed: true, commentary: view };
}

export function parseCommentaryHistoryQuery(query: {
  limit?: unknown;
  afterSeq?: unknown;
}): { limit: number; afterSeq: number | null } {
  let limit = DEFAULT_COMMENTARY_HISTORY_LIMIT;
  if (query.limit !== undefined) {
    if (typeof query.limit !== 'string' || !/^\d+$/.test(query.limit.trim())) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Query parameter "limit" must be an integer between 1 and ${MAX_COMMENTARY_HISTORY_LIMIT}`
      );
    }
    const parsed = Number(query.limit.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_COMMENTARY_HISTORY_LIMIT) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Query parameter "limit" must be an integer between 1 and ${MAX_COMMENTARY_HISTORY_LIMIT}`
      );
    }
    limit = parsed;
  }

  let afterSeq: number | null = null;
  if (query.afterSeq !== undefined) {
    if (typeof query.afterSeq !== 'string' || !/^\d+$/.test(query.afterSeq.trim())) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "afterSeq" must be a non-negative integer'
      );
    }
    const parsed = Number(query.afterSeq.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "afterSeq" must be a safe non-negative integer'
      );
    }
    afterSeq = parsed;
  }

  return { limit, afterSeq };
}

/**
 * Supplemental GET endpoint returning bounded, chronological persisted final commentary.
 *
 * - When `afterSeq` is omitted (`null`), fetches the newest `limit` completed records
 *   in descending `ballSeq` order and reverses them so the client receives chronological
 *   ascending order starting from the most recent window.
 * - When `afterSeq` is provided, preserves incremental ascending pagination (`ballSeq > afterSeq`).
 */
export async function getCommentaryHistory(
  matchId: string,
  limit: number = DEFAULT_COMMENTARY_HISTORY_LIMIT,
  afterSeq: number | null = null
): Promise<CommentaryHistoryResponse> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  const isInitialLatestQuery = afterSeq === null;
  const rows = await prisma.commentary.findMany({
    where: {
      matchId,
      status: { in: [CommentaryStatus.GENERATED, CommentaryStatus.FALLBACK] },
      ...(isInitialLatestQuery ? {} : { ballSeq: { gt: afterSeq } })
    },
    orderBy: { ballSeq: isInitialLatestQuery ? 'desc' : 'asc' },
    take: limit + 1,
    select: {
      ballId: true,
      ballSeq: true,
      text: true,
      status: true
    }
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const chronologicalPage = isInitialLatestQuery ? [...page].reverse() : page;

  return {
    commentaries: chronologicalPage.map((row) => ({
      ballId: row.ballId,
      ballSeq: row.ballSeq,
      text: row.text ?? '',
      status: row.status === CommentaryStatus.GENERATED ? 'GENERATED' : 'FALLBACK'
    })),
    hasMore
  };
}
