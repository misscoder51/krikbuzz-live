import { Prisma, PrismaClient } from '@prisma/client';
import { triggerCommentaryWorker } from '../commentary/commentaryQueue';
import { getPrisma } from '../config/prisma';
import {
  DEMO_DELIVERY_INTERVAL_MS,
  DEMO_MATCH_CONFIG,
  DEMO_MATCH_ID,
  getDemoScriptDelivery
} from '../cricket/demoConfig';
import {
  createInitialMatchState,
  processDelivery,
  reconstructMatchState,
  startNextCycle
} from '../cricket/engine';
import { buildMatchScoreboardSnapshot } from '../cricket/scorecard';
import { MatchScoreboardSnapshot, StoredBallRecord } from '../cricket/types';

export interface SimulatorStepResult {
  ball: StoredBallRecord;
  scoreboard: MatchScoreboardSnapshot;
  cycleId: number;
  inningsEnded: boolean;
  matchEnded: boolean;
  startedNewCycle: boolean;
}

export interface SimulatorStartResult {
  started: boolean;
  alreadyRunning: boolean;
  intervalMs: number;
}

export interface OverCompletedEvent {
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  inningsEnded: boolean;
  matchEnded: boolean;
}

type PrismaLike = PrismaClient | Prisma.TransactionClient;

let activeTimer: NodeJS.Timeout | null = null;
let isRunning = false;
let inFlightStep: Promise<SimulatorStepResult | null> | null = null;
let onBallCommitted:
  | ((ball: StoredBallRecord, scoreboard?: MatchScoreboardSnapshot) => void)
  | null = null;
let onOverCompleted: ((event: OverCompletedEvent) => void | Promise<void>) | null = null;

/**
 * Registers a post-commit listener invoked ONLY after a delivery transaction commits.
 * Errors thrown by the listener are caught so broadcasting never disrupts persistence.
 */
export function setBallBroadcastListener(
  listener: ((ball: StoredBallRecord, scoreboard?: MatchScoreboardSnapshot) => void) | null
): void {
  onBallCommitted = listener;
}

/**
 * Registers a post-commit listener invoked AFTER ball broadcast when an over completes
 * (either 6 legal balls or early innings/match completion). Never blocks ball broadcasting.
 */
export function setOverCompletedListener(
  listener: ((event: OverCompletedEvent) => void | Promise<void>) | null
): void {
  onOverCompleted = listener;
}

function mapDbBallToRecord(ball: {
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
    seq: ball.seq,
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

/**
 * Ensures the always-live demo match row exists without duplicating it or
 * resetting historical balls/sequence state.
 */
export async function ensureDemoMatchExists(client?: PrismaLike) {
  const prisma = client ?? getPrisma();
  const existing = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID }
  });

  if (existing) {
    return existing;
  }

  const initial = createInitialMatchState(DEMO_MATCH_CONFIG, 1);

  try {
    return await prisma.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: DEMO_MATCH_CONFIG.title,
        teamA: DEMO_MATCH_CONFIG.teamA.name,
        teamB: DEMO_MATCH_CONFIG.teamB.name,
        oversPerInnings: DEMO_MATCH_CONFIG.oversPerInnings,
        totalInnings: DEMO_MATCH_CONFIG.totalInnings,
        cycleId: initial.cycleId,
        currentInnings: initial.innings,
        currentOver: initial.overNumber,
        legalBallsInOver: initial.legalBallsInOver,
        deliveryIndex: initial.deliveryIndex,
        scriptPosition: initial.scriptPosition,
        currentStriker: initial.striker,
        currentNonStriker: initial.nonStriker,
        currentBowler: initial.bowler,
        status: 'LIVE'
      }
    });
  } catch (error) {
    // Handle concurrent creation safely by returning the existing match row.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const created = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
      if (created) {
        return created;
      }
    }
    throw error;
  }
}

/**
 * Optional synchronization hook used strictly by deterministic concurrency tests.
 * Does not alter production transaction semantics when omitted.
 */
export interface SimulatorTxHooks {
  afterLockAcquired?: () => Promise<void>;
}

/**
 * Executes exactly one deterministic delivery inside a database transaction:
 * 1. Acquires exclusive Match row lock (SELECT ... FOR UPDATE).
 * 2. Loads the match row and all persisted balls for its active cycle.
 * 3. Reconstructs authoritative engine state from persisted ball history.
 * 4. Starts a new cycle if the previous cycle finished (without resetting seq).
 * 5. Persists the new Ball record FIRST (PostgreSQL assigns monotonic seq).
 * 6. Updates the Match cursor state to match the new engine state.
 */
export async function stepMatch(
  matchId: string,
  config = DEMO_MATCH_CONFIG,
  hooks?: SimulatorTxHooks
): Promise<SimulatorStepResult> {
  const prisma = getPrisma();

  // Persist ball and match cursor inside a single PostgreSQL transaction FIRST.
  const result = await prisma.$transaction(async (tx) => {
    // Acquire the SAME Match row lock used by prediction submission so over-start locking
    // and prediction acceptance are strictly serialized with zero race condition.
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`
        SELECT "id" FROM "matches" WHERE "id" = ${matchId} FOR UPDATE
      `;
    }

    if (hooks?.afterLockAcquired) {
      await hooks.afterLockAcquired();
    }

    const match = await tx.match.findUnique({
      where: { id: matchId }
    });

    if (!match) {
      throw new Error(`Match "${matchId}" does not exist. Initialize it before stepping.`);
    }

    const cycleBallRows = await tx.ball.findMany({
      where: {
        matchId,
        cycleId: match.cycleId
      },
      orderBy: { seq: 'asc' }
    });

    const cycleBalls = cycleBallRows.map(mapDbBallToRecord);
    let currentState = reconstructMatchState(config, match.cycleId, cycleBalls);
    let startedNewCycle = false;

    if (currentState.status === 'COMPLETED') {
      currentState = startNextCycle(config, match.cycleId);
      startedNewCycle = true;
    }

    const event = getDemoScriptDelivery(currentState.innings, currentState.scriptPosition);
    const processed = processDelivery(config, currentState, event);

    // Persist the ball BEFORE updating match cursor state.
    const persistedBall = await tx.ball.create({
      data: {
        matchId: processed.ball.matchId,
        cycleId: processed.ball.cycleId,
        innings: processed.ball.innings,
        overNumber: processed.ball.overNumber,
        deliveryNumber: processed.ball.deliveryNumber,
        legalBallNumber: processed.ball.legalBallNumber,
        striker: processed.ball.striker,
        nonStriker: processed.ball.nonStriker,
        bowler: processed.ball.bowler,
        batterRuns: processed.ball.batterRuns,
        extraRuns: processed.ball.extraRuns,
        totalRuns: processed.ball.totalRuns,
        extraType: processed.ball.extraType,
        isLegal: processed.ball.isLegal,
        isWicket: processed.ball.isWicket,
        wicketType: processed.ball.wicketType,
        dismissedBatter: processed.ball.dismissedBatter
      }
    });

    await tx.match.update({
      where: { id: matchId },
      data: {
        cycleId: processed.nextState.cycleId,
        currentInnings: processed.nextState.innings,
        currentOver: processed.nextState.overNumber,
        legalBallsInOver: processed.nextState.legalBallsInOver,
        deliveryIndex: processed.nextState.deliveryIndex,
        scriptPosition: processed.nextState.scriptPosition,
        currentStriker: processed.nextState.striker,
        currentNonStriker: processed.nextState.nonStriker,
        currentBowler: processed.nextState.bowler,
        status: processed.nextState.status
      }
    });

    // Atomically enqueue exactly one durable PENDING commentary job per persisted ball.
    // No Gemini call is ever executed inside this transaction.
    if (tx.commentary && typeof tx.commentary.create === 'function') {
      await tx.commentary.create({
        data: {
          ballId: persistedBall.id,
          matchId: persistedBall.matchId,
          ballSeq: persistedBall.seq,
          status: 'PENDING'
        }
      });
    }

    const ballRecord = mapDbBallToRecord(persistedBall);
    const nextCycleBalls = startedNewCycle ? [ballRecord] : [...cycleBalls, ballRecord];
    // Compute the authoritative scoreboard ONCE per committed delivery using already-loaded balls
    // (zero extra PostgreSQL queries, never recomputed per connected fan).
    const scoreboard = buildMatchScoreboardSnapshot(
      config,
      {
        id: match.id,
        title: match.title,
        teamA: match.teamA,
        teamB: match.teamB,
        oversPerInnings: match.oversPerInnings,
        totalInnings: match.totalInnings,
        cycleId: processed.nextState.cycleId,
        currentInnings: processed.nextState.innings,
        currentStriker: processed.nextState.striker,
        currentNonStriker: processed.nextState.nonStriker,
        currentBowler: processed.nextState.bowler,
        status: processed.nextState.status
      },
      nextCycleBalls
    );

    return {
      ball: ballRecord,
      scoreboard,
      cycleId: processed.nextState.cycleId,
      inningsEnded: processed.inningsEnded,
      matchEnded: processed.matchEnded,
      startedNewCycle
    };
  });

  // Broadcast ONLY AFTER the PostgreSQL transaction has committed successfully.
  if (onBallCommitted) {
    try {
      onBallCommitted(result.ball, result.scoreboard);
    } catch (broadcastError) {
      console.error(
        '[simulator] Post-commit broadcast listener failed:',
        broadcastError instanceof Error ? broadcastError.message : broadcastError
      );
    }
  }

  // Wake the async commentary worker non-blockingly AFTER ball broadcasting.
  triggerCommentaryWorker();

  // Trigger prediction scoring asynchronously AFTER ball broadcasting when an over/innings finishes.
  const overCompleted =
    result.ball.legalBallNumber === 6 || result.inningsEnded || result.matchEnded;
  if (overCompleted && onOverCompleted) {
    const listener = onOverCompleted;
    void Promise.resolve()
      .then(() =>
        listener({
          matchId: result.ball.matchId,
          cycleId: result.ball.cycleId,
          innings: result.ball.innings,
          overNumber: result.ball.overNumber,
          inningsEnded: result.inningsEnded,
          matchEnded: result.matchEnded
        })
      )
      .catch((scoringError) => {
        console.error(
          '[simulator] Post-commit over scoring hook failed (will retry on recovery):',
          scoringError instanceof Error ? scoringError.message : scoringError
        );
      });
  }

  return result;
}

export async function stepDemoMatch(hooks?: SimulatorTxHooks): Promise<SimulatorStepResult> {
  return stepMatch(DEMO_MATCH_ID, DEMO_MATCH_CONFIG, hooks);
}

async function runSingleTickSafely(): Promise<SimulatorStepResult | null> {
  if (!isRunning || inFlightStep) {
    return null;
  }

  const stepPromise = stepDemoMatch()
    .then((result) => result)
    .catch((error) => {
      console.error(
        '[simulator] Delivery step failed (will retry on next interval):',
        error instanceof Error ? error.message : error
      );
      return null;
    })
    .finally(() => {
      inFlightStep = null;
    });

  inFlightStep = stepPromise;
  return stepPromise;
}

export function isDemoSimulatorRunning(): boolean {
  return isRunning;
}

/**
 * Starts the single process-level demo simulator worker if not already running.
 * Safe to invoke multiple times without creating duplicate loops.
 */
export async function startDemoSimulator(
  intervalMs: number = DEMO_DELIVERY_INTERVAL_MS
): Promise<SimulatorStartResult> {
  if (isRunning) {
    return {
      started: false,
      alreadyRunning: true,
      intervalMs
    };
  }

  await ensureDemoMatchExists();

  isRunning = true;
  activeTimer = setInterval(() => {
    void runSingleTickSafely();
  }, intervalMs);

  // Prevent a hanging timer from blocking explicit test exits while staying alive during normal serving.
  if (process.env.NODE_ENV === 'test') {
    activeTimer.unref();
  }

  return {
    started: true,
    alreadyRunning: false,
    intervalMs
  };
}

/**
 * Idempotent helper used by the admin-only POST /api/matches/:id/simulate endpoint.
 */
export async function ensureDemoSimulatorRunning(): Promise<SimulatorStartResult> {
  return startDemoSimulator(DEMO_DELIVERY_INTERVAL_MS);
}

/**
 * Stops the simulator timer and waits for any active delivery transaction to finish.
 */
export async function stopDemoSimulator(): Promise<void> {
  isRunning = false;
  if (activeTimer) {
    clearInterval(activeTimer);
    activeTimer = null;
  }
  if (inFlightStep) {
    await inFlightStep;
  }
}
