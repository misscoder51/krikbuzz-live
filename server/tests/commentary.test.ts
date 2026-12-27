import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiCoordinator, resetGeminiCoordinator, setGeminiCoordinatorForTests } from '../src/ai/geminiCoordinator';
import { InMemoryGeminiQuotaStore } from '../src/ai/quotaStore';
import { generateGeminiCommentary } from '../src/commentary/commentaryGenerator';
import { getCommentaryHistory, parseCommentaryHistoryQuery } from '../src/commentary/commentaryService';
import { generateFallbackCommentary } from '../src/commentary/fallbackCommentary';
import type { CommentaryBallFacts } from '../src/commentary/types';
import { resetEnvCache } from '../src/config/env';
import * as prismaModule from '../src/config/prisma';
import { BallBroadcaster } from '../src/realtime/ballBroadcaster';
import { ConnectionManager } from '../src/realtime/connectionManager';

function baseFacts(overrides: Partial<CommentaryBallFacts> = {}): CommentaryBallFacts {
  return {
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    bowler: 'Nitin Bose',
    batterRuns: 0,
    extraRuns: 0,
    totalRuns: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    overNumber: 1,
    deliveryNumber: 1,
    ...overrides
  };
}

describe('Commentary fallback templates, validation, and WS isolation', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: 'test-jwt-secret-that-is-well-over-thirty-two-characters-long',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_APP_RPM_CAP: '20',
      COMMENTARY_GEMINI_RPM_CAP: '10',
      COMMENTARY_TIMEOUT_MS: '500'
    };
    resetEnvCache();
    setGeminiCoordinatorForTests(new GeminiCoordinator({ store: new InMemoryGeminiQuotaStore() }));
  });

  afterEach(() => {
    process.env = originalEnv;
    resetEnvCache();
    resetGeminiCoordinator();
  });

  it('generates factually accurate template commentary for all delivery types', () => {
    expect(generateFallbackCommentary(baseFacts())).toBe(
      'A dot ball from Nitin Bose to Aarav Mehta.'
    );
    expect(generateFallbackCommentary(baseFacts({ batterRuns: 1, totalRuns: 1 }))).toBe(
      'Aarav Mehta takes a single off Nitin Bose.'
    );
    expect(generateFallbackCommentary(baseFacts({ batterRuns: 2, totalRuns: 2 }))).toContain('two runs');
    expect(generateFallbackCommentary(baseFacts({ batterRuns: 3, totalRuns: 3 }))).toContain('three');
    expect(generateFallbackCommentary(baseFacts({ batterRuns: 4, totalRuns: 4 }))).toBe(
      'Aarav Mehta finds the boundary for four!'
    );
    expect(generateFallbackCommentary(baseFacts({ batterRuns: 6, totalRuns: 6 }))).toBe(
      "That's six! Aarav Mehta clears the boundary."
    );
    expect(
      generateFallbackCommentary(
        baseFacts({ extraType: 'WIDE', extraRuns: 1, totalRuns: 1, isLegal: false })
      )
    ).toBe('Wide delivery from Nitin Bose. One extra run.');
    expect(
      generateFallbackCommentary(
        baseFacts({ extraType: 'NO_BALL', extraRuns: 1, totalRuns: 1, isLegal: false })
      )
    ).toBe('No-ball called. An extra run goes to the batting side.');
    expect(
      generateFallbackCommentary(
        baseFacts({ extraType: 'NO_BALL', batterRuns: 4, extraRuns: 1, totalRuns: 5, isLegal: false })
      )
    ).toContain('hits it for four, 5 total runs');
    expect(
      generateFallbackCommentary(
        baseFacts({ isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'Aarav Mehta' })
      )
    ).toBe('Wicket! Nitin Bose bowls Aarav Mehta.');

    // Run-out MUST NOT credit the bowler!
    const runOutLine = generateFallbackCommentary(
      baseFacts({ isWicket: true, wicketType: 'RUN_OUT', dismissedBatter: 'Rohan Kulkarni' })
    );
    expect(runOutLine).toBe('Wicket! Rohan Kulkarni is run out.');
    expect(runOutLine).not.toContain('Nitin Bose');
  });

  it('rejects invalid ball facts in fallback generator', () => {
    expect(() => generateFallbackCommentary(baseFacts({ striker: '' }))).toThrow();
    expect(() => generateFallbackCommentary(baseFacts({ bowler: '   ' }))).toThrow();
    expect(() => generateFallbackCommentary(baseFacts({ batterRuns: -1 }))).toThrow();
  });

  it('validates Gemini structured JSON output strictly and handles timeout/invalid JSON', async () => {
    const valid = await generateGeminiCommentary(baseFacts({ batterRuns: 4, totalRuns: 4 }), {
      apiKey: 'fake-key',
      timeoutMs: 500,
      generateContent: async () => JSON.stringify({ commentary: 'Aarav Mehta drives through cover for four!' })
    });
    expect(valid).toBe('Aarav Mehta drives through cover for four!');

    await expect(
      generateGeminiCommentary(baseFacts(), {
        apiKey: 'fake-key',
        timeoutMs: 500,
        generateContent: async () => 'not json'
      })
    ).rejects.toThrow(/invalid JSON/);

    await expect(
      generateGeminiCommentary(baseFacts(), {
        apiKey: 'fake-key',
        timeoutMs: 500,
        generateContent: async () => JSON.stringify({ commentary: 'a'.repeat(300) })
      })
    ).rejects.toThrow(/schema-invalid/);

    await expect(
      generateGeminiCommentary(baseFacts(), {
        apiKey: 'fake-key',
        timeoutMs: 500,
        generateContent: async () => JSON.stringify({ commentary: 'Line 1\n\nLine 2' })
      })
    ).rejects.toThrow(/schema-invalid/);

    await expect(
      generateGeminiCommentary(baseFacts(), {
        apiKey: 'fake-key',
        timeoutMs: 20,
        generateContent: () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(JSON.stringify({ commentary: 'Too late' })), 150);
          })
      })
    ).rejects.toThrow(/timed out/);
  });

  it('broadcasts commentary strictly to LIVE match subscribers without altering lastSentSeq', () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const demoSent: string[] = [];
    const otherSent: string[] = [];

    const makeSock = (buf: string[]) =>
      ({
        readyState: WebSocket.OPEN,
        bufferedAmount: 0,
        send: (d: string, cb?: () => void) => {
          buf.push(d);
          cb?.();
        },
        close: () => undefined,
        terminate: () => undefined
      }) as unknown as WebSocket;

    const demoConn = connections.register('demo', makeSock(demoSent), 20);
    demoConn.mode = 'LIVE';
    const otherConn = connections.register('other', makeSock(otherSent), 5);
    otherConn.mode = 'LIVE';

    const count = broadcaster.publishCommentary({
      matchId: 'demo',
      ballId: 'ball-21',
      ballSeq: 21,
      text: 'Aarav Mehta drives for four!',
      status: 'GENERATED'
    });

    expect(count).toBe(1);
    expect(otherSent).toHaveLength(0);
    expect(JSON.parse(demoSent[0])).toEqual({
      type: 'commentary',
      matchId: 'demo',
      ballId: 'ball-21',
      ballSeq: 21,
      text: 'Aarav Mehta drives for four!',
      status: 'GENERATED'
    });
    expect(demoConn.lastSentSeq).toBe(20);
  });

  it('returns the newest limit completed records reversed to ascending order when afterSeq is omitted, and preserves ascending incremental pagination when afterSeq is supplied', async () => {
    const records = Array.from({ length: 75 }, (_, i) => ({
      ballId: `ball-${i + 1}`,
      ballSeq: i + 1,
      text: `Ball ${i + 1} commentary.`,
      status: i % 5 === 0 ? 'FALLBACK' : 'GENERATED'
    }));

    const findMany = vi.fn().mockImplementation(async (args: {
      where: { matchId: string; status: { in: string[] }; ballSeq?: { gt: number } };
      orderBy: { ballSeq: 'asc' | 'desc' };
      take: number;
    }) => {
      if (args.where.matchId === 'empty-match') {
        return [];
      }
      let list = records.slice();
      if (args.where.ballSeq?.gt !== undefined) {
        list = list.filter((r) => r.ballSeq > args.where.ballSeq!.gt);
      }
      list.sort((a, b) =>
        args.orderBy.ballSeq === 'desc' ? b.ballSeq - a.ballSeq : a.ballSeq - b.ballSeq
      );
      return list.slice(0, args.take);
    });

    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue({
      match: {
        findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) =>
          where.id === 'demo' || where.id === 'empty-match' ? { id: where.id } : null
        )
      },
      commentary: { findMany }
    } as unknown as ReturnType<typeof prismaModule.getPrisma>);

    // 1. Default initial query (afterSeq omitted) -> newest 50 returned ascending (26..75)
    const latest = await getCommentaryHistory('demo', 50, null);
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          matchId: 'demo',
          status: { in: ['GENERATED', 'FALLBACK'] }
        }),
        orderBy: { ballSeq: 'desc' },
        take: 51
      })
    );
    expect(latest.hasMore).toBe(true);
    expect(latest.commentaries).toHaveLength(50);
    expect(latest.commentaries[0].ballSeq).toBe(26);
    expect(latest.commentaries[49].ballSeq).toBe(75);
    expect(latest.commentaries.map((c) => c.ballSeq)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 26)
    );

    // 2. Incremental query (afterSeq=70) -> strictly greater in ascending order (71..75)
    const incremental = await getCommentaryHistory('demo', 50, 70);
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          matchId: 'demo',
          ballSeq: { gt: 70 }
        }),
        orderBy: { ballSeq: 'asc' },
        take: 51
      })
    );
    expect(incremental.hasMore).toBe(false);
    expect(incremental.commentaries.map((c) => c.ballSeq)).toEqual([71, 72, 73, 74, 75]);

    // 3. Empty history
    const empty = await getCommentaryHistory('empty-match', 50, null);
    expect(empty).toEqual({ commentaries: [], hasMore: false });

    // 4. Existing limit/afterSeq validation preserved
    expect(parseCommentaryHistoryQuery({})).toEqual({ limit: 50, afterSeq: null });
    expect(parseCommentaryHistoryQuery({ limit: '100', afterSeq: '0' })).toEqual({
      limit: 100,
      afterSeq: 0
    });
    expect(() => parseCommentaryHistoryQuery({ limit: '101' })).toThrow();
    expect(() => parseCommentaryHistoryQuery({ limit: '0' })).toThrow();
    expect(() => parseCommentaryHistoryQuery({ afterSeq: '-1' })).toThrow();

    vi.restoreAllMocks();
  });
});
