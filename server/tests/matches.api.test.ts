import crypto from 'crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';
import { DEMO_MATCH_ID } from '../src/cricket/demoConfig';
import {
  ensureDemoMatchExists,
  stepDemoMatch,
  stopDemoSimulator
} from '../src/services/simulator.service';

interface FakeUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  updatedAt: Date;
}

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

const usersByEmail = new Map<string, FakeUser>();
const usersById = new Map<string, FakeUser>();
const matches = new Map<string, FakeMatch>();
const balls: FakeBall[] = [];
let pgSequence = 0;

function makeDb() {
  return {
    user: {
      findUnique: async ({
        where
      }: {
        where: { id?: string; email?: string };
      }) => {
        if (where.email) return usersByEmail.get(where.email) ?? null;
        if (where.id) return usersById.get(where.id) ?? null;
        return null;
      },
      create: async ({
        data
      }: {
        data: { email: string; name: string; passwordHash: string; role: Role };
      }) => {
        const now = new Date();
        const user: FakeUser = {
          id: crypto.randomUUID(),
          email: data.email,
          name: data.name,
          passwordHash: data.passwordHash,
          role: data.role,
          createdAt: now,
          updatedAt: now
        };
        usersByEmail.set(user.email, user);
        usersById.set(user.id, user);
        return user;
      }
    },
    match: {
      findMany: async () => Array.from(matches.values()).map((m) => ({ ...m })),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = matches.get(where.id);
        return found ? { ...found } : null;
      },
      create: async ({ data }: { data: Omit<FakeMatch, 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const created: FakeMatch = { ...data, createdAt: now, updatedAt: now };
        matches.set(created.id, created);
        return { ...created };
      },
      update: async ({
        where,
        data
      }: {
        where: { id: string };
        data: Partial<FakeMatch>;
      }) => {
        const existing = matches.get(where.id);
        if (!existing) throw new Error('Match not found');
        const updated: FakeMatch = { ...existing, ...data, updatedAt: new Date() };
        matches.set(where.id, updated);
        return { ...updated };
      }
    },
    ball: {
      findMany: async ({
        where
      }: {
        where: { matchId: string; cycleId?: number; seq?: { gt: number } };
      }) => {
        return balls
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
        pgSequence += 1;
        const created: FakeBall = {
          ...data,
          id: crypto.randomUUID(),
          seq: pgSequence,
          createdAt: new Date()
        };
        balls.push(created);
        return { ...created };
      }
    }
  };
}

vi.mock('../src/config/prisma', () => ({
  getPrisma: () => {
    const db = makeDb();
    return {
      ...db,
      $transaction: async <T>(fn: (tx: ReturnType<typeof makeDb>) => Promise<T>): Promise<T> =>
        fn(makeDb())
    };
  },
  disconnectPrisma: async () => undefined
}));

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-well-over-thirty-two-characters-long';

describe('Matches REST API (mocked Prisma)', () => {
  const originalEnv = process.env;

  beforeEach(async () => {
    usersByEmail.clear();
    usersById.clear();
    matches.clear();
    balls.length = 0;
    pgSequence = 0;

    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: TEST_JWT_SECRET,
      JWT_EXPIRES_IN: '1h',
      BCRYPT_SALT_ROUNDS: '4',
      CLIENT_ORIGIN: 'http://localhost:5173'
    };
    resetEnvCache();

    await ensureDemoMatchExists();
    await stepDemoMatch();
    await stepDemoMatch();
    await stepDemoMatch();
  });

  afterEach(async () => {
    await stopDemoSimulator();
    process.env = originalEnv;
    resetEnvCache();
  });

  it('GET /api/matches returns the demo match with derived score, overs, run rate, and scorecard', async () => {
    const app = createApp();
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    const demo = res.body.matches[0];
    expect(demo.id).toBe(DEMO_MATCH_ID);
    expect(demo.teamA).toBe('Harbor Strikers');
    expect(demo.teamB).toBe('Crestwood Blazers');
    expect(demo.currentInnings).toBe(1);
    expect(demo.score).toBe(2); // Ball 1: 1, Ball 2: wide(1), Ball 3: 0
    expect(demo.overs).toBe('0.2');
    expect(demo.status).toBe('LIVE');
    expect(demo.scorecard.innings).toHaveLength(1);
  });

  it('GET /api/matches/demo/balls?since=0 returns { balls: [...] } in ascending seq order', async () => {
    const app = createApp();
    const res = await request(app).get('/api/matches/demo/balls?since=0');

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['balls']);
    expect(res.body.balls).toHaveLength(3);
    expect(res.body.balls.map((b: FakeBall) => b.seq)).toEqual([1, 2, 3]);
    expect(typeof res.body.balls[0].seq).toBe('number');
    expect(res.body.balls[1].extraType).toBe('WIDE');
    expect(res.body.balls[1].legalBallNumber).toBeNull();
  });

  it('supports incremental retrieval with ?since=<seq>', async () => {
    const app = createApp();
    const res = await request(app).get('/api/matches/demo/balls?since=2');

    expect(res.status).toBe(200);
    expect(res.body.balls).toHaveLength(1);
    expect(res.body.balls[0].seq).toBe(3);
  });

  it('rejects invalid since parameters and unknown match IDs', async () => {
    const app = createApp();

    for (const badSince of ['-1', 'abc', '1.5']) {
      const res = await request(app).get(`/api/matches/demo/balls?since=${badSince}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }

    const unknown = await request(app).get('/api/matches/unknown/balls?since=0');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('MATCH_NOT_FOUND');
  });

  it('protects POST /api/matches/demo/simulate with ADMIN-only RBAC and idempotency', async () => {
    const app = createApp();

    const unauth = await request(app).post('/api/matches/demo/simulate');
    expect(unauth.status).toBe(401);

    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'SecurePassword123',
      name: 'Regular Fan'
    });

    const fanAttempt = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanSignup.body.token}`);
    expect(fanAttempt.status).toBe(403);

    const adminUser: FakeUser = {
      id: crypto.randomUUID(),
      email: 'admin@example.com',
      name: 'Match Admin',
      passwordHash: await bcrypt.hash('AdminPassword123', 4),
      role: Role.ADMIN,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    usersByEmail.set(adminUser.email, adminUser);
    usersById.set(adminUser.id, adminUser);

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@example.com',
      password: 'AdminPassword123'
    });

    const firstStart = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(firstStart.status).toBe(200);
    expect(firstStart.body).toMatchObject({
      matchId: 'demo',
      simulatorRunning: true,
      alreadyRunning: false,
      deliveryIntervalMs: 2500
    });

    const secondStart = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(secondStart.status).toBe(200);
    expect(secondStart.body.alreadyRunning).toBe(true);

    const unknownMatch = await request(app)
      .post('/api/matches/does-not-exist/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(unknownMatch.status).toBe(404);
  });
});
