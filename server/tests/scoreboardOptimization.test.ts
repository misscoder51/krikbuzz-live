import crypto from 'crypto';
import request from 'supertest';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';
import * as prismaModule from '../src/config/prisma';
import { DEMO_MATCH_CONFIG, DEMO_MATCH_ID } from '../src/cricket/demoConfig';
import * as scorecardModule from '../src/cricket/scorecard';
import type { MatchScoreboardSnapshot, StoredBallRecord } from '../src/cricket/types';
import { BallBroadcaster } from '../src/realtime/ballBroadcaster';
import { ConnectionManager } from '../src/realtime/connectionManager';
import { replayMissedBalls } from '../src/realtime/replayService';
import {
  setBallBroadcastListener,
  stepDemoMatch
} from '../src/services/simulator.service';

function makeFakeBall(seq: number, overrides: Partial<StoredBallRecord> = {}): StoredBallRecord {
  return {
    id: `ball-${seq}`,
    seq,
    matchId: DEMO_MATCH_ID,
    cycleId: 1,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    deliveryNumber: ((seq - 1) % 6) + 1,
    legalBallNumber: ((seq - 1) % 6) + 1,
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    bowler: 'Nitin Bose',
    batterRuns: 1,
    extraRuns: 0,
    totalRuns: 1,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    createdAt: new Date('2026-12-27T10:00:00.000Z'),
    ...overrides
  };
}

describe('Phase 7.2: Tail history API, single scorecard computation & 50-client snapshot fan-out', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: 'test-jwt-secret-that-is-well-over-thirty-two-characters-long',
      GEMINI_API_KEY: ''
    };
    resetEnvCache();
  });

  afterEach(() => {
    setBallBroadcastListener(null);
    vi.restoreAllMocks();
    process.env = originalEnv;
    resetEnvCache();
  });

  it('supports tail=30 returning newest 30 balls chronologically while preserving complete since semantics and validation', async () => {
    const balls = Array.from({ length: 75 }, (_, i) => makeFakeBall(i + 1));

    const findMany = vi.fn().mockImplementation(async (args: {
      where: { matchId: string; seq?: { gt?: number; lte?: number } };
      orderBy: { seq: 'asc' | 'desc' };
      take?: number;
    }) => {
      if (args.where.matchId === 'empty') {
        return [];
      }
      let list = balls.slice();
      if (args.where.seq?.gt !== undefined) {
        list = list.filter((b) => b.seq > args.where.seq!.gt!);
      }
      if (args.where.seq?.lte !== undefined) {
        list = list.filter((b) => b.seq <= args.where.seq!.lte!);
      }
      list.sort((a, b) => (args.orderBy.seq === 'desc' ? b.seq - a.seq : a.seq - b.seq));
      return args.take !== undefined ? list.slice(0, args.take) : list;
    });

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      match: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === DEMO_MATCH_ID || where.id === 'empty' ? { id: where.id } : null
        )
      },
      ball: { findMany }
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    const app = createApp();

    // 1. tail=30 returns newest 30 balls in ascending order (46..75)
    const tailRes = await request(app).get('/api/matches/demo/balls?tail=30');
    expect(tailRes.status).toBe(200);
    expect(tailRes.body.balls).toHaveLength(30);
    expect(tailRes.body.balls.map((b: StoredBallRecord) => b.seq)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 46)
    );

    // 1b. tail=30&beforeSeq=50 strictly excludes balls > 50 and returns newest 30 ascending (21..50)
    const boundedTailRes = await request(app).get('/api/matches/demo/balls?tail=30&beforeSeq=50');
    expect(boundedTailRes.status).toBe(200);
    expect(boundedTailRes.body.balls).toHaveLength(30);
    expect(boundedTailRes.body.balls.map((b: StoredBallRecord) => b.seq)).toEqual(
      Array.from({ length: 30 }, (_, i) => i + 21)
    );

    // 2. since=10 remains complete and ascending (11..75, never truncated)
    const sinceRes = await request(app).get('/api/matches/demo/balls?since=10');
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls).toHaveLength(65);
    expect(sinceRes.body.balls[0].seq).toBe(11);
    expect(sinceRes.body.balls[64].seq).toBe(75);

    // 3. Empty match returns empty balls
    const emptyRes = await request(app).get('/api/matches/empty/balls?tail=30');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({ balls: [] });

    // 4. Reject invalid combinations and bounds
    expect((await request(app).get('/api/matches/demo/balls?since=5&tail=30')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?since=5&beforeSeq=50')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?beforeSeq=50')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=30&beforeSeq=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=30&beforeSeq=abc')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=0')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=201')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?tail=abc')).status).toBe(400);
    expect((await request(app).get('/api/matches/demo/balls?since=-1')).status).toBe(400);
    expect((await request(app).get('/api/matches/unknown/balls?tail=30')).status).toBe(404);
  });

  it('computes the scoreboard ONCE per committed delivery across normal, wide, no-ball, wicket, and innings transition, fanning identical snapshots to 50 clients', async () => {
    let seqCounter = 0;
    let matchRow = {
      id: DEMO_MATCH_ID,
      title: DEMO_MATCH_CONFIG.title,
      teamA: DEMO_MATCH_CONFIG.teamA.name,
      teamB: DEMO_MATCH_CONFIG.teamB.name,
      oversPerInnings: DEMO_MATCH_CONFIG.oversPerInnings,
      totalInnings: DEMO_MATCH_CONFIG.totalInnings,
      cycleId: 1,
      currentInnings: 1,
      currentOver: 1,
      legalBallsInOver: 0,
      deliveryIndex: 0,
      scriptPosition: 0,
      currentStriker: DEMO_MATCH_CONFIG.teamA.battingOrder[0],
      currentNonStriker: DEMO_MATCH_CONFIG.teamA.battingOrder[1],
      currentBowler: DEMO_MATCH_CONFIG.teamB.bowlers[0],
      status: 'LIVE' as const,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const dbBalls: StoredBallRecord[] = [];

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: DEMO_MATCH_ID }]),
      match: {
        findUnique: vi.fn().mockImplementation(async () => ({ ...matchRow })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof matchRow> }) => {
          matchRow = { ...matchRow, ...data, updatedAt: new Date() };
          return { ...matchRow };
        })
      },
      ball: {
        findMany: vi.fn().mockImplementation(async () =>
          dbBalls.filter((b) => b.cycleId === matchRow.cycleId).map((b) => ({ ...b }))
        ),
        create: vi.fn().mockImplementation(async ({ data }: { data: Omit<StoredBallRecord, 'id' | 'seq' | 'createdAt'> }) => {
          seqCounter += 1;
          const row: StoredBallRecord = {
            ...data,
            id: crypto.randomUUID(),
            seq: seqCounter,
            createdAt: new Date()
          };
          dbBalls.push(row);
          return row;
        })
      },
      commentary: {
        create: vi.fn().mockResolvedValue({ id: 'comm-id' })
      }
    };

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx)
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    // Wire 50 simultaneous LIVE WebSocket clients
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const clientPayloads: string[][] = Array.from({ length: 50 }, () => []);

    for (let i = 0; i < 50; i++) {
      const sock = {
        readyState: WebSocket.OPEN,
        bufferedAmount: 0,
        send: (data: string, cb?: () => void) => {
          clientPayloads[i].push(data);
          cb?.();
        },
        close: () => undefined,
        terminate: () => undefined
      } as unknown as WebSocket;
      const conn = connections.register(DEMO_MATCH_ID, sock, 0);
      conn.mode = 'LIVE';
    }

    const publishedSnapshots: MatchScoreboardSnapshot[] = [];
    setBallBroadcastListener((ball, scoreboard) => {
      if (scoreboard) {
        publishedSnapshots.push(scoreboard);
      }
      broadcaster.publishBall(ball, scoreboard);
    });

    const scorecardSpy = vi.spyOn(scorecardModule, 'buildMatchScoreboardSnapshot');

    // Step through entire Innings 1 + first 3 balls of Innings 2 (covers dot, 1, 2, 3, 4, 6, WIDE, NO_BALL, wickets, innings transition, chase target & RRR)
    let sawWide = false;
    let sawNoBall = false;
    let sawWicket = false;
    let sawInnings2Target = false;

    const totalSteps = 38;
    for (let step = 0; step < totalSteps; step++) {
      const res = await stepDemoMatch();
      if (res.ball.extraType === 'WIDE') sawWide = true;
      if (res.ball.extraType === 'NO_BALL') sawNoBall = true;
      if (res.ball.isWicket) sawWicket = true;
      if (
        res.scoreboard.currentInnings === 2 &&
        res.scoreboard.target !== null &&
        res.scoreboard.requiredRunRate !== null
      ) {
        sawInnings2Target = true;
      }
    }

    expect(sawWide).toBe(true);
    expect(sawNoBall).toBe(true);
    expect(sawWicket).toBe(true);
    expect(sawInnings2Target).toBe(true);

    // Crucial efficiency invariant: EXACTLY 1 scorecard computation per committed delivery, NOT 50!
    expect(scorecardSpy).toHaveBeenCalledTimes(totalSteps);
    expect(publishedSnapshots).toHaveLength(totalSteps);

    // Crucial consistency invariant: ALL 50 connected fans received the exact same serialized JSON payload for every seq
    for (let clientIdx = 0; clientIdx < 50; clientIdx++) {
      expect(clientPayloads[clientIdx]).toHaveLength(totalSteps);
      expect(clientPayloads[clientIdx]).toEqual(clientPayloads[0]);
    }

    const lastParsed = JSON.parse(clientPayloads[0][totalSteps - 1]);
    expect(lastParsed.type).toBe('ball');
    expect(lastParsed.seq).toBe(totalSteps);
    expect(lastParsed.scoreboard.lastBallSeq).toBe(totalSteps);
    expect(lastParsed.scoreboard.currentInnings).toBe(2);
    expect(lastParsed.scoreboard.target).toBeGreaterThan(0);
    expect(lastParsed.scoreboard.scorecard.innings).toHaveLength(2);

    // Empty match snapshot watermark is 0
    const emptySnapshot = scorecardModule.buildMatchScoreboardSnapshot(
      DEMO_MATCH_CONFIG,
      {
        id: 'empty',
        title: 'Empty',
        teamA: 'A',
        teamB: 'B',
        oversPerInnings: 5,
        totalInnings: 2,
        cycleId: 1,
        currentInnings: 1,
        currentStriker: 'P1',
        currentNonStriker: 'P2',
        currentBowler: 'B1',
        status: 'LIVE'
      },
      []
    );
    expect(emptySnapshot.lastBallSeq).toBe(0);
  });

  it('never broadcasts a scoreboard when the delivery transaction fails and keeps legacy ball events compatible during replay', async () => {
    const broadcastSpy = vi.fn();
    setBallBroadcastListener(broadcastSpy);

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      $transaction: async () => {
        throw new Error('DB commit failed');
      }
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    await expect(stepDemoMatch()).rejects.toThrow('DB commit failed');
    expect(broadcastSpy).not.toHaveBeenCalled();

    // Replay without embedded scoreboard preserves exact legacy `{ type: "ball", seq, ... }` contract
    const sent: string[] = [];
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const sock = {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: (d: string, cb?: () => void) => {
        sent.push(d);
        cb?.();
      },
      close: () => undefined,
      terminate: () => undefined
    } as unknown as WebSocket;
    const conn = connections.register(DEMO_MATCH_ID, sock, 2);

    await replayMissedBalls(conn, connections, broadcaster, {
      batchSize: 2,
      fetchBatch: async (_matchId, afterSeq) =>
        afterSeq === 2 ? [makeFakeBall(3), makeFakeBall(4)] : []
    });

    expect(sent.map((raw) => JSON.parse(raw).seq)).toEqual([3, 4]);
    expect(JSON.parse(sent[0]).scoreboard).toBeUndefined();
    expect(conn.mode).toBe('LIVE');
  });

  it('derives cross-cycle lastBallSeq when active cycle is empty while keeping scoreboard scoped to the active cycle, and returns 0 for truly empty matches', async () => {
    const matches = [
      {
        id: 'cycle-gap',
        title: 'Cycle Gap Match',
        teamA: 'Alpha XI',
        teamB: 'Beta XI',
        oversPerInnings: 5,
        totalInnings: 2,
        cycleId: 2, // Active cycle has 0 deliveries yet
        currentInnings: 1,
        currentOver: 1,
        legalBallsInOver: 0,
        deliveryIndex: 0,
        scriptPosition: 0,
        currentStriker: 'A1',
        currentNonStriker: 'A2',
        currentBowler: 'B1',
        status: 'LIVE' as const,
        createdAt: new Date(),
        updatedAt: new Date()
      },
      {
        id: 'truly-empty',
        title: 'Truly Empty Match',
        teamA: 'Gamma XI',
        teamB: 'Delta XI',
        oversPerInnings: 5,
        totalInnings: 2,
        cycleId: 1,
        currentInnings: 1,
        currentOver: 1,
        legalBallsInOver: 0,
        deliveryIndex: 0,
        scriptPosition: 0,
        currentStriker: 'G1',
        currentNonStriker: 'G2',
        currentBowler: 'D1',
        status: 'LIVE' as const,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    ];
    const allBalls: StoredBallRecord[] = [
      makeFakeBall(1799, { matchId: 'cycle-gap', cycleId: 1 }),
      makeFakeBall(1800, { matchId: 'cycle-gap', cycleId: 1 })
    ];

    const tx = {
      match: {
        findMany: vi.fn().mockResolvedValue(matches)
      },
      ball: {
        findMany: vi.fn().mockImplementation(async (args: {
          where: { matchId: string; cycleId?: number };
          orderBy: { seq: 'asc' | 'desc' };
          take?: number;
        }) => {
          let rows = allBalls.filter((b) => b.matchId === args.where.matchId);
          if (args.where.cycleId !== undefined) {
            rows = rows.filter((b) => b.cycleId === args.where.cycleId);
          }
          rows.sort((a, b) => (args.orderBy.seq === 'desc' ? b.seq - a.seq : a.seq - b.seq));
          return args.take !== undefined ? rows.slice(0, args.take) : rows;
        })
      }
    };

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx)
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    const app = createApp();
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);

    const gapMatch = res.body.matches.find((m: MatchScoreboardSnapshot) => m.id === 'cycle-gap');
    const emptyMatch = res.body.matches.find((m: MatchScoreboardSnapshot) => m.id === 'truly-empty');

    // Scoreboard stays empty (active Cycle 2 only) while watermark preserves Cycle 1's max seq 1800!
    expect(gapMatch.cycleId).toBe(2);
    expect(gapMatch.score).toBe(0);
    expect(gapMatch.wickets).toBe(0);
    expect(gapMatch.overs).toBe('0.0');
    expect(gapMatch.lastBallSeq).toBe(1800);

    // Truly empty match still returns 0
    expect(emptyMatch.score).toBe(0);
    expect(emptyMatch.lastBallSeq).toBe(0);
  });

  it('proves simulator rolls cycleId and persists Cycle N+1 Ball 1 atomically in one transaction', async () => {
    let matchRow = {
      id: DEMO_MATCH_ID,
      title: DEMO_MATCH_CONFIG.title,
      teamA: DEMO_MATCH_CONFIG.teamA.name,
      teamB: DEMO_MATCH_CONFIG.teamB.name,
      oversPerInnings: DEMO_MATCH_CONFIG.oversPerInnings,
      totalInnings: DEMO_MATCH_CONFIG.totalInnings,
      cycleId: 1,
      currentInnings: 1,
      currentOver: 1,
      legalBallsInOver: 0,
      deliveryIndex: 0,
      scriptPosition: 0,
      currentStriker: DEMO_MATCH_CONFIG.teamA.battingOrder[0],
      currentNonStriker: DEMO_MATCH_CONFIG.teamA.battingOrder[1],
      currentBowler: DEMO_MATCH_CONFIG.teamB.bowlers[0],
      status: 'LIVE' as const,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const dbBalls: StoredBallRecord[] = [];
    let seq = 0;

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: DEMO_MATCH_ID }]),
      match: {
        findUnique: vi.fn().mockImplementation(async () => ({ ...matchRow })),
        update: vi.fn().mockImplementation(async ({ data }: { data: Partial<typeof matchRow> }) => {
          matchRow = { ...matchRow, ...data };
          return { ...matchRow };
        })
      },
      ball: {
        findMany: vi.fn().mockImplementation(async () =>
          dbBalls.filter((b) => b.cycleId === matchRow.cycleId).map((b) => ({ ...b }))
        ),
        create: vi.fn().mockImplementation(async ({ data }: { data: Omit<StoredBallRecord, 'id' | 'seq' | 'createdAt'> }) => {
          seq += 1;
          const row: StoredBallRecord = { ...data, id: crypto.randomUUID(), seq, createdAt: new Date() };
          dbBalls.push(row);
          return row;
        })
      },
      commentary: { create: vi.fn().mockResolvedValue({ id: 'c' }) }
    };

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx)
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    // Run until Cycle 1 completes and Cycle 2 begins on the next step
    let rolledResult = null;
    for (let i = 0; i < 80; i++) {
      const step = await stepDemoMatch();
      if (step.startedNewCycle) {
        rolledResult = step;
        break;
      }
    }

    expect(rolledResult).not.toBeNull();
    expect(rolledResult!.ball.cycleId).toBe(2);
    expect(matchRow.cycleId).toBe(2);
    expect(rolledResult!.scoreboard.cycleId).toBe(2);
    expect(rolledResult!.scoreboard.lastBallSeq).toBe(rolledResult!.ball.seq);
    expect(dbBalls.filter((b) => b.cycleId === 2)).toHaveLength(1);
  });
});
