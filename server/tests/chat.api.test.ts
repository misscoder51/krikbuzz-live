import crypto from 'crypto';
import request from 'supertest';
import { ChatModerationStatus, Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';
import { BallBroadcaster } from '../src/realtime/ballBroadcaster';
import { ConnectionManager } from '../src/realtime/connectionManager';
import {
  postChatMessage,
  setChatBroadcastListener
} from '../src/services/chat.service';
import { chatRateLimiter, SlidingWindowRateLimiter } from '../src/utils/chatRateLimiter';
import WebSocket from 'ws';

interface FakeUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeMessage {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  moderationStatus: ChatModerationStatus;
  moderationCategory: string | null;
  createdAt: Date;
}

const usersByEmail = new Map<string, FakeUser>();
const usersById = new Map<string, FakeUser>();
const matches = new Set<string>();
const messages: FakeMessage[] = [];
let callOrder: string[] = [];

vi.mock('../src/config/prisma', () => ({
  getPrisma: () => ({
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
        where.email ? usersByEmail.get(where.email) ?? null : where.id ? usersById.get(where.id) ?? null : null,
      create: async ({ data }: { data: Omit<FakeUser, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const now = new Date();
        const user: FakeUser = { id: crypto.randomUUID(), ...data, createdAt: now, updatedAt: now };
        usersByEmail.set(user.email, user);
        usersById.set(user.id, user);
        return user;
      }
    },
    match: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        matches.has(where.id) ? { id: where.id } : null
    },
    chatMessage: {
      create: async ({
        data
      }: {
        data: {
          matchId: string;
          userId: string;
          text: string;
          moderationStatus: ChatModerationStatus;
          moderationCategory: string | null;
        };
      }) => {
        callOrder.push('db.create');
        const created: FakeMessage = {
          id: crypto.randomUUID(),
          ...data,
          createdAt: new Date(Date.now() + messages.length)
        };
        messages.push(created);
        return {
          ...created,
          user: { id: data.userId, name: usersById.get(data.userId)?.name ?? 'Fan' }
        };
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        messages.find((m) => m.id === where.id) ?? null,
      findMany: async ({
        where,
        take
      }: {
        where: { matchId: string };
        take: number;
      }) => {
        return messages
          .filter((m) => m.matchId === where.matchId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take)
          .map((m) => ({
            ...m,
            user: { id: m.userId, name: usersById.get(m.userId)?.name ?? 'Fan' }
          }));
      }
    }
  }),
  disconnectPrisma: async () => undefined
}));

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-well-over-thirty-two-characters-long';

async function signupFan(name: string, email: string) {
  const app = createApp();
  const res = await request(app).post('/api/auth/signup').send({
    email,
    password: 'FanPassword123',
    name
  });
  return { id: res.body.user.id as string, token: res.body.token as string };
}

describe('Chat API, rate limiting before LLM, and WS isolation (mocked Prisma)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    usersByEmail.clear();
    usersById.clear();
    matches.clear();
    matches.add('demo');
    matches.add('other');
    messages.length = 0;
    callOrder = [];
    chatRateLimiter.reset();
    setChatBroadcastListener(null);

    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: TEST_JWT_SECRET,
      JWT_EXPIRES_IN: '1h',
      BCRYPT_SALT_ROUNDS: '4',
      CLIENT_ORIGIN: 'http://localhost:5173',
      GEMINI_API_KEY: ''
    };
    resetEnvCache();
  });

  afterEach(() => {
    setChatBroadcastListener(null);
    process.env = originalEnv;
    resetEnvCache();
  });

  it('enforces auth, validation, match existence, 422 moderation rejection, and 429 rate limiting with Retry-After', async () => {
    const app = createApp();
    const fan = await signupFan('Cricket Fan', 'fan@example.com');

    expect((await request(app).post('/api/matches/demo/chat').send({ text: 'Hello' })).status).toBe(401);

    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ text: '   ' })
      ).status
    ).toBe(400);

    expect(
      (
        await request(app)
          .post('/api/matches/missing/chat')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ text: 'Hello' })
      ).status
    ).toBe(404);

    // Track persist-before-broadcast ordering.
    setChatBroadcastListener(() => {
      callOrder.push('ws.broadcast');
    });

    // 1st message: with no GEMINI_API_KEY configured, fail-closed policy returns 503 for unclassified text
    const unverified = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: '  What a brilliant six!  ', userId: 'spoofed', moderationStatus: 'APPROVED' });
    expect(unverified.status).toBe(503);
    expect(unverified.body.error.code).toBe('MODERATION_UNAVAILABLE');
    expect(callOrder).toEqual([]);
    expect(messages).toHaveLength(0);

    // 2nd message: obvious severe abuse caught by fallback -> 422, NOT persisted, NOT broadcast
    const blocked = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'I will kill you' });
    expect(blocked.status).toBe(422);
    expect(callOrder).toEqual([]);
    expect(messages).toHaveLength(0);

    // Regression: previously bypassed abusive phrasing fails closed with 503 (never persisted/broadcast)
    const bypassedAttempt = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'You are a worthless scum and I will hunt you down and hurt you badly' });
    expect(bypassedAttempt.status).toBe(503);
    expect(messages).toHaveLength(0);

    // Send 2 more messages (total 5 including rejected/unavailable attempts)
    for (let i = 0; i < 2; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Cheer ${i}` });
      expect(res.status).toBe(503);
    }

    // 6th message inside rolling 10s window -> 429 with Retry-After header
    const limited = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'One too many' });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // Verify approved path persists BEFORE broadcast when LLM approves
    const llmFan = await signupFan('Approved Fan', 'approved@example.com');
    const approvedResult = await postChatMessage(
      'demo',
      llmFan.id,
      { text: 'What a brilliant six!' },
      {
        moderationOptions: {
          llmModerator: async () => ({ allowed: true, category: null, reasonCode: null })
        }
      }
    );
    expect(approvedResult.message).toMatchObject({
      matchId: 'demo',
      user: { id: llmFan.id, name: 'Approved Fan' },
      text: 'What a brilliant six!',
      moderationStatus: 'APPROVED'
    });
    expect(callOrder).toEqual(['db.create', 'ws.broadcast']);

    // History returns only the 1 approved message
    const history = await request(app).get('/api/matches/demo/chat?limit=10');
    expect(history.status).toBe(200);
    expect(history.body.messages).toHaveLength(1);
    expect(history.body.messages[0].text).toBe('What a brilliant six!');
    expect(history.body.messages[0].user.email).toBeUndefined();
  });

  it('runs the rate limiter BEFORE invoking the LLM moderator', async () => {
    const fan = await signupFan('Quota Fan', 'quota@example.com');
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    let llmCalls = 0;

    for (let i = 0; i < 5; i += 1) {
      await postChatMessage(
        'demo',
        fan.id,
        { text: `Msg ${i}` },
        {
          rateLimiter: limiter,
          now: 5000,
          moderationOptions: {
            llmModerator: async () => {
              llmCalls += 1;
              return { allowed: true, category: null, reasonCode: null };
            }
          }
        }
      );
    }

    expect(llmCalls).toBe(5);
    await expect(
      postChatMessage(
        'demo',
        fan.id,
        { text: 'Should be limited before LLM' },
        {
          rateLimiter: limiter,
          now: 5000,
          moderationOptions: {
            llmModerator: async () => {
              llmCalls += 1;
              return { allowed: true, category: null, reasonCode: null };
            }
          }
        }
      )
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(llmCalls).toBe(5);
  });

  it('broadcasts chat events only to matching match subscribers without changing lastSentSeq', () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const demoSent: string[] = [];
    const otherSent: string[] = [];

    const demoSocket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (d: string, cb?: () => void) => { demoSent.push(d); cb?.(); }, close: () => undefined, terminate: () => undefined };
    const otherSocket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: (d: string, cb?: () => void) => { otherSent.push(d); cb?.(); }, close: () => undefined, terminate: () => undefined };

    const demoConn = connections.register('demo', demoSocket as unknown as WebSocket, 42);
    connections.register('other', otherSocket as unknown as WebSocket, 7);

    const count = broadcaster.publishChat({
      id: 'msg-1',
      matchId: 'demo',
      user: { id: 'u1', name: 'Fan' },
      text: 'Huge six!',
      createdAt: '2026-12-24T00:00:00.000Z'
    });

    expect(count).toBe(1);
    expect(demoSent).toHaveLength(1);
    expect(otherSent).toHaveLength(0);
    expect(JSON.parse(demoSent[0])).toEqual({
      type: 'chat',
      message: {
        id: 'msg-1',
        matchId: 'demo',
        user: { id: 'u1', name: 'Fan' },
        text: 'Huge six!',
        createdAt: '2026-12-24T00:00:00.000Z'
      }
    });
    // Chat must NEVER modify ball lastSentSeq!
    expect(demoConn.lastSentSeq).toBe(42);
  });
});
