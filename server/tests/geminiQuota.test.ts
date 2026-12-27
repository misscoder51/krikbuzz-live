import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyGeminiError } from '../src/ai/errors';
import {
  GeminiCoordinator,
  resetGeminiCoordinator,
  setGeminiCoordinatorForTests
} from '../src/ai/geminiCoordinator';
import { InMemoryGeminiQuotaStore } from '../src/ai/quotaStore';
import { getNextPacificMidnightUtc, getPacificQuotaDate } from '../src/ai/quotaTime';
import { askMatch } from '../src/ask/askService';
import type { ActiveMatchSnapshot } from '../src/ask/matchQueries';
import { isNotableDeliveryForGemini } from '../src/commentary/eligibility';
import { processNextCommentaryJob } from '../src/commentary/commentaryService';
import type { CommentaryBallFacts } from '../src/commentary/types';
import { resetEnvCache } from '../src/config/env';
import * as prismaModule from '../src/config/prisma';
import { DEMO_MATCH_CONFIG } from '../src/cricket/demoConfig';
import { moderateChatMessage } from '../src/moderation/moderationService';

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

describe('Centralized Gemini Quota Coordinator & Free-Tier Optimization', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: 'test-jwt-secret-that-is-well-over-thirty-two-characters-long',
      GEMINI_API_KEY: 'test-dummy-key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      GEMINI_APP_RPM_CAP: '4',
      GEMINI_APP_DAILY_CAP: '5',
      COMMENTARY_GEMINI_RPM_CAP: '2',
      COMMENTARY_GEMINI_DAILY_CAP: '2',
      COMMENTARY_MAX_ATTEMPTS: '2'
    };
    resetEnvCache();
  });

  afterEach(() => {
    process.env = originalEnv;
    resetEnvCache();
    resetGeminiCoordinator();
    vi.restoreAllMocks();
  });

  it('computes Pacific quota dates and next midnight cleanly across PST/PDT', () => {
    // 2026-12-28 07:59:59Z is still 2026-12-27 23:59:59 PST (UTC-8)
    const beforeReset = new Date('2026-12-28T07:59:59Z');
    const afterReset = new Date('2026-12-28T08:00:01Z');
    expect(getPacificQuotaDate(beforeReset)).toBe('2026-12-27');
    expect(getPacificQuotaDate(afterReset)).toBe('2026-12-28');

    const nextMidnight = getNextPacificMidnightUtc(beforeReset);
    expect(getPacificQuotaDate(nextMidnight)).toBe('2026-12-28');
    expect(nextMidnight.getTime()).toBeGreaterThan(beforeReset.getTime());
    expect(nextMidnight.getTime() - beforeReset.getTime()).toBeLessThanOrEqual(2000);
  });

  it('classifies RPM vs RPD 429 errors accurately without misclassifying as AUTH_ERROR', () => {
    const rpdErr = {
      status: 429,
      message: JSON.stringify({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'You exceeded your current quota',
          details: [
            {
              violations: [
                { quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }
              ]
            },
            { retryDelay: '35s' }
          ]
        }
      })
    };
    expect(classifyGeminiError(rpdErr)).toMatchObject({
      category: 'RATE_LIMIT_RPD',
      httpStatus: 429,
      retryDelayMs: 35_000
    });

    const rpmErr = {
      status: 429,
      message: 'RESOURCE_EXHAUSTED: GenerateRequestsPerMinutePerProject. Please retry in 12s.'
    };
    expect(classifyGeminiError(rpmErr)).toMatchObject({
      category: 'RATE_LIMIT_RPM',
      httpStatus: 429,
      retryDelayMs: 12_000
    });

    const authErr = { status: 403, message: 'PERMISSION_DENIED: API key not valid' };
    expect(classifyGeminiError(authErr).category).toBe('AUTH_ERROR');
  });

  it('enforces shared global RPM, reserved interactive headroom, and daily caps surviving simulated restarts', async () => {
    const store = new InMemoryGeminiQuotaStore();
    let clockMs = Date.parse('2026-12-28T01:00:00Z'); // 2026-12-27 in Pacific
    const coord = new GeminiCoordinator({
      store,
      now: () => clockMs,
      random: () => 0,
      maxConcurrent: 2
    });

    const okGen = async () => '{"ok":true}';

    // Commentary allowed up to COMMENTARY_GEMINI_RPM_CAP=2 (while global RPM=4 reserves 2 slots for interactive!)
    await coord.execute({ feature: 'commentary', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen });
    await coord.execute({ feature: 'commentary', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen });
    await expect(
      coord.execute({ feature: 'commentary', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen })
    ).rejects.toMatchObject({ category: 'BUDGET_EXHAUSTED' });

    // Interactive moderation & ask CAN still use the 2 reserved RPM slots!
    await coord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen });
    await coord.execute({ feature: 'ask', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen });

    // Global RPM=4 now exhausted for all features
    await expect(
      coord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen })
    ).rejects.toMatchObject({ category: 'BUDGET_EXHAUSTED' });

    // Advance past 60s window; simulate Railway RESTART with a brand new coordinator sharing the same persistent store!
    clockMs += 61_000;
    const restartedCoord = new GeminiCoordinator({
      store,
      now: () => clockMs,
      random: () => 0,
      maxConcurrent: 2
    });

    // Global daily cap is 5; 4 already used before restart -> exactly 1 more request allowed!
    await restartedCoord.execute({ feature: 'ask', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen });
    await expect(
      restartedCoord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen })
    ).rejects.toMatchObject({ category: 'BUDGET_EXHAUSTED' });

    // After Pacific midnight (2026-12-28T08:00:01Z), daily budget resets cleanly!
    clockMs = Date.parse('2026-12-28T08:00:01Z');
    await expect(
      restartedCoord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: okGen })
    ).resolves.toBe('{"ok":true}');

    const metrics = restartedCoord.getMetrics();
    expect(metrics.attempted).toBe(2);
    expect(metrics.succeeded).toBe(2);
    expect(metrics.budgetRejected).toBe(1);
  });

  it('prevents concurrent callers from overspending the remaining daily budget', async () => {
    process.env.GEMINI_APP_DAILY_CAP = '2';
    process.env.GEMINI_APP_RPM_CAP = '10';
    resetEnvCache();

    const store = new InMemoryGeminiQuotaStore();
    const coord = new GeminiCoordinator({ store, maxConcurrent: 5, random: () => 0 });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        coord.execute({
          feature: 'ask',
          timeoutMs: 500,
          systemInstruction: 's',
          contents: 'c',
          generateContent: async () => '{"intent":"SCORE"}'
        })
      )
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(3);
  });

  it('opens a shared cooldown on RPM 429 and suspends until Pacific midnight on RPD 429 with zero immediate retry', async () => {
    const store = new InMemoryGeminiQuotaStore();
    const clockMs = Date.parse('2026-12-28T02:00:00Z');
    const coord = new GeminiCoordinator({ store, now: () => clockMs, random: () => 0 });

    let calls = 0;
    await expect(
      coord.execute({
        feature: 'commentary',
        timeoutMs: 500,
        systemInstruction: 's',
        contents: 'c',
        generateContent: async () => {
          calls += 1;
          throw { status: 429, message: 'RESOURCE_EXHAUSTED: PerMinute quota exceeded. retry in 15s' };
        }
      })
    ).rejects.toMatchObject({ category: 'RATE_LIMIT_RPM' });
    expect(calls).toBe(1); // Zero immediate retries!

    // Shared cooldown blocks moderation & ask too!
    await expect(
      coord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: async () => 'x' })
    ).rejects.toMatchObject({ category: 'COOLDOWN_ACTIVE' });
    expect(coord.getMetrics().cooldownActive).toBe(true);
    expect(coord.getMetrics().rateLimit429).toBe(1);

    // Separate test for RPD 429 suspension until next Pacific midnight
    const rpdStore = new InMemoryGeminiQuotaStore();
    const rpdCoord = new GeminiCoordinator({ store: rpdStore, now: () => clockMs, random: () => 0 });
    await expect(
      rpdCoord.execute({
        feature: 'ask',
        timeoutMs: 500,
        systemInstruction: 's',
        contents: 'c',
        generateContent: async () => {
          throw { status: 429, message: 'PerDay quota exhausted' };
        }
      })
    ).rejects.toMatchObject({ category: 'RATE_LIMIT_RPD' });
    expect(rpdCoord.getMetrics().dailyBlocked).toBe(true);
    expect(rpdCoord.getMetrics().dailyBlockedUntil).toBe('2026-12-28T08:00:00.000Z');
  });

  it('selects only notable deliveries for Gemini commentary and immediately falls back to TEMPLATE for ordinary balls and 429', async () => {
    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 0 }), { innings: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 })).toBe(false);
    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 1, totalRuns: 1 }), { innings: 1, overNumber: 1, deliveryNumber: 2, legalBallNumber: 2 })).toBe(false);
    expect(isNotableDeliveryForGemini(baseFacts({ extraType: 'WIDE', extraRuns: 1, totalRuns: 1, isLegal: false }), { innings: 1, overNumber: 1, deliveryNumber: 3, legalBallNumber: null })).toBe(false);

    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 4, totalRuns: 4 }), { innings: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 })).toBe(true);
    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 6, totalRuns: 6 }), { innings: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 })).toBe(true);
    expect(isNotableDeliveryForGemini(baseFacts({ isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'Aarav Mehta' }), { innings: 1, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 })).toBe(true);
    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 0 }), { innings: 1, overNumber: 1, deliveryNumber: 6, legalBallNumber: 6 })).toBe(true);
    expect(isNotableDeliveryForGemini(baseFacts({ batterRuns: 1, totalRuns: 1 }), { innings: 2, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1 })).toBe(true);

    const store = new InMemoryGeminiQuotaStore();
    setGeminiCoordinatorForTests(new GeminiCoordinator({ store, random: () => 0 }));
    let savedUpdate: Record<string, unknown> | null = null;
    const genSpy = vi.fn().mockRejectedValue({ status: 429, message: 'PerMinute limit' });

    const makeMockPrisma = (ballOverrides: Record<string, unknown>) => ({
      commentary: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'comm-1',
          ballId: 'ball-1',
          matchId: 'demo',
          ballSeq: 1,
          attempts: 0,
          ball: {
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
            innings: 1,
            overNumber: 1,
            deliveryNumber: 2,
            legalBallNumber: 2,
            ...ballOverrides
          }
        }),
        updateMany: vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => {
          savedUpdate = args.data;
          return { count: 1 };
        })
      }
    });

    // Ordinary ball -> TEMPLATE directly, ZERO Gemini calls
    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue(makeMockPrisma({ batterRuns: 1, totalRuns: 1 }) as unknown as ReturnType<typeof prismaModule.getPrisma>);
    const ordinaryRes = await processNextCommentaryJob({ generatorConfig: { generateContent: genSpy } });
    expect(ordinaryRes.processed).toBe(true);
    expect(ordinaryRes.commentary?.status).toBe('FALLBACK');
    expect(ordinaryRes.commentary?.generationSource).toBe('TEMPLATE');
    expect(genSpy).not.toHaveBeenCalled();

    // Notable ball hitting 429 -> immediately FALLBACK/TEMPLATE (NOT requeued, NOT stuck PENDING!)
    vi.spyOn(prismaModule, 'getPrisma').mockReturnValue(makeMockPrisma({ batterRuns: 6, totalRuns: 6 }) as unknown as ReturnType<typeof prismaModule.getPrisma>);
    const notableRes = await processNextCommentaryJob({ generatorConfig: { generateContent: genSpy } });
    expect(notableRes.processed).toBe(true);
    expect(notableRes.requeued).toBeUndefined();
    expect(notableRes.commentary?.status).toBe('FALLBACK');
    expect(savedUpdate?.lastErrorCode).toBe('RATE_LIMIT_RPM');
    expect(genSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps moderation fail-closed (503) and Ask safe (503) when Gemini quota is exhausted', async () => {
    process.env.GEMINI_APP_DAILY_CAP = '1';
    resetEnvCache();
    const store = new InMemoryGeminiQuotaStore();
    const coord = new GeminiCoordinator({ store, random: () => 0 });
    setGeminiCoordinatorForTests(coord);

    // Exhaust the single daily slot
    await coord.execute({ feature: 'moderation', timeoutMs: 500, systemInstruction: 's', contents: 'c', generateContent: async () => '{"allowed":true,"category":null,"reasonCode":null}' });

    // Moderation must fail closed (UNAVAILABLE -> HTTP 503 in chat service), NEVER approving unmoderated text!
    const modOutcome = await moderateChatMessage('Hello everyone, what a match!', {
      llmConfig: { generateContent: async () => '{"allowed":true,"category":null,"reasonCode":null}' }
    });
    expect(modOutcome.allowed).toBe(false);
    expect(modOutcome.status).toBe('UNAVAILABLE');

    // Ask the Match must return HTTP 503 safely without inventing statistics
    const snap: ActiveMatchSnapshot = {
      config: DEMO_MATCH_CONFIG,
      match: {
        id: 'demo',
        title: DEMO_MATCH_CONFIG.title,
        teamA: DEMO_MATCH_CONFIG.teamA.name,
        teamB: DEMO_MATCH_CONFIG.teamB.name,
        oversPerInnings: 5,
        totalInnings: 2,
        cycleId: 1,
        currentInnings: 1,
        currentOver: 1,
        legalBallsInOver: 0,
        currentStriker: 'Aarav Mehta',
        currentNonStriker: 'Rohan Kulkarni',
        currentBowler: 'Nitin Bose',
        status: 'LIVE'
      },
      cycleBalls: []
    };
    await expect(
      askMatch('demo', 'What is the score?', {
        loadSnapshot: async () => snap,
        classifierConfig: { generateContent: async () => '{"intent":"SCORE"}' }
      })
    ).rejects.toMatchObject({ statusCode: 503 });
  });
});
