import crypto from 'crypto';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { PredictionBucket, Prisma, Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';
import {
  recoverUnscoredCompletedOvers,
  scoreCompletedOver
} from '../src/services/prediction.service';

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
  status: 'LIVE' | 'PAUSED' | 'COMPLETED';
}

interface FakeBall {
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  totalRuns: number;
  isLegal: boolean;
}

interface FakePrediction {
  id: string;
  matchId: string;
  userId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number;
  actualRuns: number | null;
  scoredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const usersByEmail = new Map<string, FakeUser>();
const usersById = new Map<string, FakeUser>();
const matches = new Map<string, FakeMatch>();
const balls: FakeBall[] = [];
const predictions: FakePrediction[] = [];

function makeDb() {
  return {
    $queryRaw: async () => [{ id: 'demo' }],
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.email) return usersByEmail.get(where.email) ?? null;
        if (where.id) return usersById.get(where.id) ?? null;
        return null;
      },
      create: async ({ data }: { data: Omit<FakeUser, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const user: FakeUser = { id: crypto.randomUUID(), ...data, createdAt: now, updatedAt: now };
        usersByEmail.set(user.email, user);
        usersById.set(user.id, user);
        return user;
      }
    },
    match: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = matches.get(where.id);
        return found ? { ...found } : null;
      }
    },
    ball: {
      findMany: async ({
        where
      }: {
        where: { matchId: string; cycleId?: number; innings?: number; overNumber?: number };
      }) =>
        balls.filter(
          (b) =>
            b.matchId === where.matchId &&
            (where.cycleId === undefined || b.cycleId === where.cycleId) &&
            (where.innings === undefined || b.innings === where.innings) &&
            (where.overNumber === undefined || b.overNumber === where.overNumber)
        ),
      count: async ({
        where
      }: {
        where: { matchId: string; cycleId?: number; innings?: number; overNumber?: number; isLegal?: boolean };
      }) =>
        balls.filter(
          (b) =>
            b.matchId === where.matchId &&
            (where.cycleId === undefined || b.cycleId === where.cycleId) &&
            (where.innings === undefined || b.innings === where.innings) &&
            (where.overNumber === undefined || b.overNumber === where.overNumber) &&
            (where.isLegal === undefined || b.isLegal === where.isLegal)
        ).length
    },
    prediction: {
      create: async ({
        data
      }: {
        data: {
          matchId: string;
          userId: string;
          cycleId: number;
          innings: number;
          overNumber: number;
          bucket: PredictionBucket;
        };
      }) => {
        const dup = predictions.find(
          (p) =>
            p.userId === data.userId &&
            p.matchId === data.matchId &&
            p.cycleId === data.cycleId &&
            p.innings === data.innings &&
            p.overNumber === data.overNumber
        );
        if (dup) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
            code: 'P2002',
            clientVersion: '6.19.3'
          });
        }
        const now = new Date();
        const created: FakePrediction = {
          id: crypto.randomUUID(),
          ...data,
          points: 0,
          actualRuns: null,
          scoredAt: null,
          createdAt: now,
          updatedAt: now
        };
        predictions.push(created);
        return { ...created };
      },
      findMany: async ({
        where
      }: {
        where: {
          matchId?: string;
          cycleId?: number;
          innings?: number;
          overNumber?: number;
          userId?: string;
          scoredAt?: null;
        };
      }) => {
        const filtered = predictions.filter((p) => {
          if (where.matchId !== undefined && p.matchId !== where.matchId) return false;
          if (where.cycleId !== undefined && p.cycleId !== where.cycleId) return false;
          if (where.innings !== undefined && p.innings !== where.innings) return false;
          if (where.overNumber !== undefined && p.overNumber !== where.overNumber) return false;
          if (where.userId !== undefined && p.userId !== where.userId) return false;
          if (where.scoredAt === null && p.scoredAt !== null) return false;
          return true;
        });
        return filtered.map((p) => ({
          ...p,
          user: { name: usersById.get(p.userId)?.name ?? 'Unknown' }
        }));
      },
      updateMany: async ({
        where,
        data
      }: {
        where: { id: string; scoredAt: null };
        data: { actualRuns: number; points: number; scoredAt: Date };
      }) => {
        let count = 0;
        for (const p of predictions) {
          if (p.id === where.id && p.scoredAt === null) {
            p.actualRuns = data.actualRuns;
            p.points = data.points;
            p.scoredAt = data.scoredAt;
            count += 1;
          }
        }
        return { count };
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

async function createTestUser(name: string, email: string, role: Role = Role.FAN) {
  const app = createApp();
  if (role === Role.ADMIN) {
    const admin: FakeUser = {
      id: crypto.randomUUID(),
      email,
      name,
      passwordHash: await bcrypt.hash('AdminPass123', 4),
      role: Role.ADMIN,
      createdAt: new Date(),
      updatedAt: new Date()
    };
    usersByEmail.set(email, admin);
    usersById.set(admin.id, admin);
    const login = await request(app).post('/api/auth/login').send({ email, password: 'AdminPass123' });
    return { id: admin.id, token: login.body.token as string };
  }
  const signup = await request(app).post('/api/auth/signup').send({
    email,
    password: 'FanPassword123',
    name
  });
  return { id: signup.body.user.id as string, token: signup.body.token as string };
}

describe('Predictions API, idempotent scoring, and leaderboard (mocked Prisma)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    usersByEmail.clear();
    usersById.clear();
    matches.clear();
    balls.length = 0;
    predictions.length = 0;

    matches.set('demo', {
      id: 'demo',
      title: 'Demo Match',
      teamA: 'Harbor Strikers',
      teamB: 'Crestwood Blazers',
      oversPerInnings: 5,
      totalInnings: 2,
      cycleId: 1,
      currentInnings: 1,
      currentOver: 1,
      status: 'LIVE'
    });

    // Over 1 has started (1 ball committed) -> only (1, 2) is open!
    balls.push({ matchId: 'demo', cycleId: 1, innings: 1, overNumber: 1, totalRuns: 1, isLegal: true });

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
  });

  afterEach(() => {
    process.env = originalEnv;
    resetEnvCache();
  });

  it('enforces FAN-only RBAC, strips extra fields, validates inputs, and rejects duplicates & locked overs', async () => {
    const app = createApp();
    const fan = await createTestUser('Fan One', 'fan1@example.com');
    const admin = await createTestUser('Admin User', 'admin@example.com', Role.ADMIN);

    expect(
      (await request(app).post('/api/matches/demo/predictions').send({ innings: 1, over: 2, bucket: '6-10' })).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${admin.token}`)
          .send({ innings: 1, over: 2, bucket: '6-10' })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 2, bucket: '99+' })
      ).status
    ).toBe(400);

    // Already started over 1 -> 409
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 1, bucket: '0-5' })
      ).status
    ).toBe(409);

    // Arbitrary future over 4 -> 409
    expect(
      (
        await request(app)
          .post('/api/matches/demo/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 4, bucket: '0-5' })
      ).status
    ).toBe(409);

    // Unknown match -> 404
    expect(
      (
        await request(app)
          .post('/api/matches/missing/predictions')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ innings: 1, over: 2, bucket: '6-10' })
      ).status
    ).toBe(404);

    // Valid open target (1, 2); malicious extra fields are ignored/stripped
    const created = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({
        innings: 1,
        over: 2,
        bucket: '6-10',
        cycleId: 999,
        userId: 'spoofed',
        points: 100
      });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      matchId: 'demo',
      cycleId: 1,
      innings: 1,
      over: 2,
      bucket: '6-10',
      status: 'PENDING',
      points: 0
    });

    // Duplicate prediction for same user/match/cycle/innings/over -> 409
    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE_PREDICTION');
  });

  it('scores completed overs idempotently including extras and orders leaderboard deterministically', async () => {
    const app = createApp();
    const fanA = await createTestUser('Asha', 'asha@example.com');
    const fanB = await createTestUser('Vikram', 'vikram@example.com');
    const fanC = await createTestUser('Kabir', 'kabir@example.com');

    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 2, bucket: '11+' }); // exact -> 10
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanB.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' }); // adjacent -> 3
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanC.token}`)
      .send({ innings: 1, over: 2, bucket: '0-5' }); // miss -> 0

    // Add an older cycle prediction for fanC that must NOT affect cycle 1 leaderboard.
    predictions.push({
      id: crypto.randomUUID(),
      matchId: 'demo',
      userId: fanC.id,
      cycleId: 0,
      innings: 1,
      overNumber: 1,
      bucket: PredictionBucket.ELEVEN_PLUS,
      points: 100,
      actualRuns: 15,
      scoredAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date()
    });

    // Over 2 total: wide(1) + no-ball+4(5) + four(4) + two(2) = 12 runs -> "11+"
    balls.push(
      { matchId: 'demo', cycleId: 1, innings: 1, overNumber: 2, totalRuns: 1, isLegal: false },
      { matchId: 'demo', cycleId: 1, innings: 1, overNumber: 2, totalRuns: 5, isLegal: false },
      { matchId: 'demo', cycleId: 1, innings: 1, overNumber: 2, totalRuns: 4, isLegal: true },
      { matchId: 'demo', cycleId: 1, innings: 1, overNumber: 2, totalRuns: 2, isLegal: true }
    );

    const firstScore = await scoreCompletedOver('demo', 1, 1, 2);
    expect(firstScore.actualRuns).toBe(12);
    expect(firstScore.actualBucket).toBe('11+');
    expect(firstScore.scoredCount).toBe(3);

    // Repeating scoring MUST award zero additional updates.
    const secondScore = await scoreCompletedOver('demo', 1, 1, 2);
    expect(secondScore.scoredCount).toBe(0);

    const lb = await request(app).get('/api/matches/demo/leaderboard');
    expect(lb.status).toBe(200);
    expect(lb.body.cycleId).toBe(1);
    expect(lb.body.entries.map((e: { displayName: string; totalPoints: number; correctPredictions: number; rank: number }) => ({
      rank: e.rank,
      name: e.displayName,
      pts: e.totalPoints,
      exact: e.correctPredictions
    }))).toEqual([
      { rank: 1, name: 'Asha', pts: 10, exact: 1 },
      { rank: 2, name: 'Vikram', pts: 3, exact: 0 },
      { rank: 3, name: 'Kabir', pts: 0, exact: 0 }
    ]);
    // Ensure sensitive user fields never leak.
    expect(lb.body.entries[0].email).toBeUndefined();
    expect(lb.body.entries[0].passwordHash).toBeUndefined();
  });

  it('recovers unscored predictions for already completed overs', async () => {
    const app = createApp();
    const fan = await createTestUser('Recover Fan', 'recover@example.com');
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });

    // Simulate over 2 having completed (cursor advanced to over 3) while scoring hook hadn't run yet.
    matches.get('demo')!.currentOver = 3;
    balls.push({ matchId: 'demo', cycleId: 1, innings: 1, overNumber: 2, totalRuns: 8, isLegal: true });

    const recovered = await recoverUnscoredCompletedOvers('demo');
    expect(recovered).toHaveLength(1);
    expect(recovered[0].scoredCount).toBe(1);
    expect(recovered[0].actualRuns).toBe(8);
  });
});
