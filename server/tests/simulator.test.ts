import crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_MATCH_ID } from '../src/cricket/demoConfig';
import {
  ensureDemoMatchExists,
  isDemoSimulatorRunning,
  startDemoSimulator,
  stepDemoMatch,
  stopDemoSimulator
} from '../src/services/simulator.service';

interface FakeMatch {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversPerInnings: number;
  totalInnings: number;
  cycleId: number;
  currentInnings: number;
  currentOver: number;
  legalBallsInOver: number;
  deliveryIndex: number;
  scriptPosition: number;
  currentStriker: string;
  currentNonStriker: string;
  currentBowler: string;
  status: 'LIVE' | 'PAUSED' | 'COMPLETED';
  createdAt: Date;
  updatedAt: Date;
}

interface FakeBall {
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
}

const matches = new Map<string, FakeMatch>();
const balls: FakeBall[] = [];
let pgSequence = 0; // Simulates PostgreSQL SERIAL sequence (never resets across cycles/restarts).
let callOrder: string[] = [];
let failNextMatchUpdate = false;

function makeClient(storeMatches: Map<string, FakeMatch>, storeBalls: FakeBall[], trackOrder = false) {
  return {
    match: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = storeMatches.get(where.id);
        return found ? { ...found } : null;
      },
      create: async ({ data }: { data: Omit<FakeMatch, 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const created: FakeMatch = { ...data, createdAt: now, updatedAt: now };
        storeMatches.set(created.id, created);
        return { ...created };
      },
      update: async ({
        where,
        data
      }: {
        where: { id: string };
        data: Partial<FakeMatch>;
      }) => {
        if (trackOrder) {
          callOrder.push('match.update');
        }
        if (failNextMatchUpdate) {
          failNextMatchUpdate = false;
          throw new Error('Simulated DB failure during match cursor update');
        }
        const existing = storeMatches.get(where.id);
        if (!existing) {
          throw new Error(`Match not found: ${where.id}`);
        }
        const updated: FakeMatch = { ...existing, ...data, updatedAt: new Date() };
        storeMatches.set(where.id, updated);
        return { ...updated };
      }
    },
    ball: {
      findMany: async ({
        where
      }: {
        where: { matchId: string; cycleId?: number; seq?: { gt: number } };
      }) => {
        return storeBalls
          .filter((b) => {
            if (b.matchId !== where.matchId) return false;
            if (where.cycleId !== undefined && b.cycleId !== where.cycleId) return false;
            if (where.seq?.gt !== undefined && b.seq <= where.seq.gt) return false;
            return true;
          })
          .sort((a, b) => a.seq - b.seq)
          .map((b) => ({ ...b }));
      },
      create: async ({ data }: { data: Omit<FakeBall, 'id' | 'seq' | 'createdAt'> }) => {
        if (trackOrder) {
          callOrder.push('ball.create');
        }
        // PostgreSQL SERIAL advances even if a subsequent statement in the transaction fails.
        pgSequence += 1;
        const created: FakeBall = {
          ...data,
          id: crypto.randomUUID(),
          seq: pgSequence,
          createdAt: new Date()
        };
        storeBalls.push(created);
        return { ...created };
      }
    }
  };
}

vi.mock('../src/config/prisma', () => ({
  getPrisma: () => {
    const client = makeClient(matches, balls, true);
    return {
      ...client,
      $transaction: async <T>(fn: (tx: ReturnType<typeof makeClient>) => Promise<T>): Promise<T> => {
        // Snapshot both tables to emulate PostgreSQL rollback on transaction failure.
        const matchBackup = new Map(
          Array.from(matches.entries()).map(([k, v]) => [k, { ...v }])
        );
        const ballsBackup = balls.map((b) => ({ ...b }));
        const txClient = makeClient(matches, balls, true);

        try {
          return await fn(txClient);
        } catch (error) {
          matches.clear();
          for (const [k, v] of matchBackup.entries()) {
            matches.set(k, v);
          }
          balls.length = 0;
          balls.push(...ballsBackup);
          throw error;
        }
      }
    };
  },
  disconnectPrisma: async () => undefined
}));

describe('Demo simulator, persistent sequences, and recovery (mocked Prisma)', () => {
  beforeEach(() => {
    matches.clear();
    balls.length = 0;
    pgSequence = 0;
    callOrder = [];
    failNextMatchUpdate = false;
  });

  afterEach(async () => {
    await stopDemoSimulator();
  });

  it('initializes the demo match once with ID "demo" and never duplicates it', async () => {
    const first = await ensureDemoMatchExists();
    const second = await ensureDemoMatchExists();

    expect(first.id).toBe(DEMO_MATCH_ID);
    expect(second.id).toBe(DEMO_MATCH_ID);
    expect(matches.size).toBe(1);
    expect(first.oversPerInnings).toBe(5);
    expect(first.totalInnings).toBe(2);
  });

  it('persists the ball strictly before updating match cursor state', async () => {
    await ensureDemoMatchExists();
    callOrder = [];

    const result = await stepDemoMatch();
    expect(result.ball.seq).toBe(1);
    expect(callOrder).toEqual(['ball.create', 'match.update']);
  });

  it('completes a full deterministic 2-innings cycle, preserves history, starts cycle 2, and never resets seq', async () => {
    await ensureDemoMatchExists();

    let cycle1BallsCount = 0;
    while (true) {
      const step = await stepDemoMatch();
      cycle1BallsCount += 1;
      if (step.matchEnded) {
        expect(step.cycleId).toBe(1);
        break;
      }
    }

    const cycle1Balls = balls.filter((b) => b.cycleId === 1);
    expect(cycle1Balls).toHaveLength(cycle1BallsCount);
    const lastCycle1Seq = cycle1Balls[cycle1Balls.length - 1].seq;

    // Next step starts cycle 2 without deleting cycle 1 balls or resetting seq.
    const firstOfCycle2 = await stepDemoMatch();
    expect(firstOfCycle2.startedNewCycle).toBe(true);
    expect(firstOfCycle2.cycleId).toBe(2);
    expect(firstOfCycle2.ball.cycleId).toBe(2);
    expect(firstOfCycle2.ball.seq).toBe(lastCycle1Seq + 1);
    expect(balls.filter((b) => b.cycleId === 1)).toHaveLength(cycle1BallsCount);

    // Deterministic outcome matches ball 1 of cycle 1.
    expect(firstOfCycle2.ball.batterRuns).toBe(cycle1Balls[0].batterRuns);
    expect(firstOfCycle2.ball.extraRuns).toBe(cycle1Balls[0].extraRuns);
    expect(firstOfCycle2.ball.extraType).toBe(cycle1Balls[0].extraType);
  });

  it('resumes seamlessly after simulated restart without resetting seq or repeating persisted deliveries', async () => {
    await ensureDemoMatchExists();
    const b1 = await stepDemoMatch();
    const b2 = await stepDemoMatch();

    // Simulated restart: stop in-memory simulator guard and start again.
    await stopDemoSimulator();
    await startDemoSimulator(60_000);
    const b3 = await stepDemoMatch();

    expect(b1.ball.seq).toBe(1);
    expect(b2.ball.seq).toBe(2);
    expect(b3.ball.seq).toBe(3);
    expect(b3.ball.deliveryNumber).toBe(3);
    expect(balls).toHaveLength(3);
  });

  it('rolls back cleanly on transaction failure without corrupting cursor or advancing completed deliveries', async () => {
    await ensureDemoMatchExists();
    const b1 = await stepDemoMatch();
    expect(b1.ball.seq).toBe(1);

    failNextMatchUpdate = true;
    await expect(stepDemoMatch()).rejects.toThrow(/Simulated DB failure/);

    // Rollback preserves only ball 1; cursor remains unchanged.
    expect(balls).toHaveLength(1);
    expect(matches.get(DEMO_MATCH_ID)?.scriptPosition).toBe(1);

    // Retry succeeds; seq advances monotonically (gap allowed, no duplicate seq!).
    const retry = await stepDemoMatch();
    expect(retry.ball.seq).toBeGreaterThan(b1.ball.seq);
    expect(balls).toHaveLength(2);
  });

  it('prevents duplicate simulator workers via singleton guard', async () => {
    const first = await startDemoSimulator(60_000);
    expect(first.started).toBe(true);
    expect(first.alreadyRunning).toBe(false);
    expect(isDemoSimulatorRunning()).toBe(true);

    const second = await startDemoSimulator(60_000);
    expect(second.started).toBe(false);
    expect(second.alreadyRunning).toBe(true);
    expect(isDemoSimulatorRunning()).toBe(true);
  });
});
