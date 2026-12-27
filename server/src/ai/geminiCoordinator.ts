import { GoogleGenAI, type Schema } from '@google/genai';
import { getEnv } from '../config/env';
import {
  classifyGeminiError,
  GeminiCoordinatorError
} from './errors';
import {
  defaultPrismaQuotaStore,
  type GeminiFeature,
  type GeminiQuotaStore
} from './quotaStore';
import { getNextPacificMidnightUtc, getPacificQuotaDate } from './quotaTime';

const ONE_MINUTE_MS = 60_000;
const MAX_CONCURRENT_REQUESTS = 2;
const DEFAULT_RPM_COOLDOWN_MS = 20_000;
const MAX_RPM_COOLDOWN_MS = 120_000;
const TRANSIENT_RETRY_BASE_MS = 400;

export interface GeminiExecuteParams {
  feature: GeminiFeature;
  model?: string;
  apiKey?: string;
  timeoutMs: number;
  systemInstruction: string;
  contents: string;
  temperature?: number;
  responseSchema?: Schema;
  generateContent?: (params: {
    model: string;
    systemInstruction: string;
    contents: string;
    timeoutMs: number;
  }) => Promise<string | undefined>;
}

export interface GeminiMetricsSnapshot {
  quotaDatePacific: string;
  caps: {
    globalRpm: number;
    globalDaily: number;
    commentaryRpm: number;
    commentaryDaily: number;
  };
  attempted: number;
  succeeded: number;
  budgetRejected: number;
  rateLimit429: number;
  byFeature: Record<GeminiFeature, number>;
  inFlight: number;
  recentGlobalRpmUsed: number;
  recentCommentaryRpmUsed: number;
  cooldownActive: boolean;
  cooldownUntil: string | null;
  dailyBlocked: boolean;
  dailyBlockedUntil: string | null;
  commentaryGeneratedByGemini: number;
  commentaryGeneratedByTemplate: number;
}

export interface GeminiCoordinatorOptions {
  store?: GeminiQuotaStore;
  now?: () => number;
  random?: () => number;
  maxConcurrent?: number;
}

/**
 * Single centralized coordinator through which ALL Gemini API requests must pass.
 *
 * Enforces:
 * - SDK retries disabled (`httpOptions.retryOptions.attempts = 1`) to eliminate nested retry storms.
 * - Shared global 60s RPM cap & daily budget (persisted in PostgreSQL, America/Los_Angeles quota date).
 * - Lower-priority commentary caps so interactive moderation & Ask retain reserved headroom.
 * - Shared circuit-breaker cooldown on HTTP 429 (RPM backoff+jitter; RPD pause until next Pacific midnight).
 * - Priority: moderation (1) > ask (2) > commentary (3).
 * - Zero secret, header, or prompt logging.
 */
export class GeminiCoordinator {
  private readonly store: GeminiQuotaStore;
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private readonly maxConcurrent: number;

  private readonly clients = new Map<string, GoogleGenAI>();
  private globalTimestamps: number[] = [];
  private commentaryTimestamps: number[] = [];
  private inFlight = 0;

  private consecutiveRpm429 = 0;
  private cooldownUntilMs = 0;
  private dailyBlockedUntilMs = 0;

  private attempted = 0;
  private succeeded = 0;
  private budgetRejected = 0;
  private rateLimit429 = 0;
  private byFeature: Record<GeminiFeature, number> = {
    moderation: 0,
    ask: 0,
    commentary: 0
  };
  private commentaryGeminiCount = 0;
  private commentaryTemplateCount = 0;

  constructor(options: GeminiCoordinatorOptions = {}) {
    this.store = options.store ?? defaultPrismaQuotaStore;
    this.nowFn = options.now ?? (() => Date.now());
    this.randomFn = options.random ?? Math.random;
    this.maxConcurrent = options.maxConcurrent ?? MAX_CONCURRENT_REQUESTS;
  }

  public recordCommentarySource(source: 'GEMINI' | 'TEMPLATE'): void {
    if (source === 'GEMINI') {
      this.commentaryGeminiCount += 1;
    } else {
      this.commentaryTemplateCount += 1;
    }
  }

  private getClient(apiKey: string): GoogleGenAI {
    let client = this.clients.get(apiKey);
    if (!client) {
      // Disable SDK internal 5x retries (especially on 429!) so the coordinator controls all attempts.
      client = new GoogleGenAI({
        apiKey,
        httpOptions: {
          retryOptions: {
            attempts: 1
          }
        }
      });
      this.clients.set(apiKey, client);
    }
    return client;
  }

  private pruneWindows(nowMs: number): void {
    const cutoff = nowMs - ONE_MINUTE_MS;
    this.globalTimestamps = this.globalTimestamps.filter((ts) => ts > cutoff);
    this.commentaryTimestamps = this.commentaryTimestamps.filter((ts) => ts > cutoff);
  }

  private computeRpmCooldownMs(retryDelayMs: number | null): number {
    this.consecutiveRpm429 += 1;
    const expBase = Math.min(
      MAX_RPM_COOLDOWN_MS,
      DEFAULT_RPM_COOLDOWN_MS * Math.pow(2, Math.min(this.consecutiveRpm429 - 1, 3))
    );
    const base = retryDelayMs !== null ? Math.max(retryDelayMs, DEFAULT_RPM_COOLDOWN_MS) : expBase;
    const capped = Math.min(MAX_RPM_COOLDOWN_MS, base);
    const jitter = Math.round(capped * 0.2 * this.randomFn());
    return Math.min(MAX_RPM_COOLDOWN_MS, capped + jitter);
  }

  private async runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new GeminiCoordinatorError('TIMEOUT', `Gemini request timed out after ${timeoutMs}ms`)
            );
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Synchronously checks in-memory circuit breakers, concurrency, and RPM windows,
   * then reserves one persistent daily slot inside PostgreSQL before releasing the request.
   */
  private async acquireSlot(feature: GeminiFeature): Promise<string> {
    const env = getEnv();
    const nowMs = this.nowFn();
    const nowDate = new Date(nowMs);
    const quotaDate = getPacificQuotaDate(nowDate);

    this.pruneWindows(nowMs);

    if (this.dailyBlockedUntilMs > nowMs) {
      this.budgetRejected += 1;
      void this.store.recordBudgetRejection(quotaDate).catch(() => undefined);
      throw new GeminiCoordinatorError(
        'RATE_LIMIT_RPD',
        'Daily Gemini quota suspended until next Pacific reset'
      );
    }

    if (this.cooldownUntilMs > nowMs) {
      this.budgetRejected += 1;
      void this.store.recordBudgetRejection(quotaDate).catch(() => undefined);
      throw new GeminiCoordinatorError(
        'COOLDOWN_ACTIVE',
        'Gemini coordinator cooldown is active'
      );
    }

    if (this.inFlight >= this.maxConcurrent) {
      this.budgetRejected += 1;
      void this.store.recordBudgetRejection(quotaDate).catch(() => undefined);
      throw new GeminiCoordinatorError(
        'BUDGET_EXHAUSTED',
        'Gemini concurrency limit reached'
      );
    }

    const globalRpmCap = env.GEMINI_APP_RPM_CAP;
    const commentaryRpmCap = Math.min(env.COMMENTARY_GEMINI_RPM_CAP, globalRpmCap);
    // Reserve interactive RPM headroom so commentary cannot starve moderation & Ask.
    const reservedInteractiveRpm =
      feature === 'commentary' && globalRpmCap >= 4
        ? Math.min(2, Math.max(0, globalRpmCap - commentaryRpmCap))
        : 0;

    if (this.globalTimestamps.length >= globalRpmCap) {
      this.budgetRejected += 1;
      void this.store.recordBudgetRejection(quotaDate).catch(() => undefined);
      throw new GeminiCoordinatorError(
        'BUDGET_EXHAUSTED',
        'Global Gemini RPM cap reached'
      );
    }

    if (feature === 'commentary') {
      const globalRemaining = globalRpmCap - this.globalTimestamps.length;
      if (
        commentaryRpmCap <= 0 ||
        this.commentaryTimestamps.length >= commentaryRpmCap ||
        globalRemaining <= reservedInteractiveRpm
      ) {
        this.budgetRejected += 1;
        void this.store.recordBudgetRejection(quotaDate).catch(() => undefined);
        throw new GeminiCoordinatorError(
          'BUDGET_EXHAUSTED',
          'Commentary Gemini RPM budget exhausted'
        );
      }
    }

    // Reserve daily quota persistently in PostgreSQL (atomic SELECT ... FOR UPDATE).
    const reservation = await this.store.reserveDaily({
      feature,
      now: nowDate,
      globalDailyCap: env.GEMINI_APP_DAILY_CAP,
      commentaryDailyCap: Math.min(env.COMMENTARY_GEMINI_DAILY_CAP, env.GEMINI_APP_DAILY_CAP)
    });

    if (!reservation.allowed) {
      this.budgetRejected += 1;
      if (reservation.reason === 'RATE_LIMIT_RPD' && reservation.blockedUntil) {
        this.dailyBlockedUntilMs = Math.max(
          this.dailyBlockedUntilMs,
          reservation.blockedUntil.getTime()
        );
      } else if (reservation.reason === 'COOLDOWN_ACTIVE' && reservation.blockedUntil) {
        this.cooldownUntilMs = Math.max(
          this.cooldownUntilMs,
          reservation.blockedUntil.getTime()
        );
      }
      throw new GeminiCoordinatorError(
        reservation.reason,
        `Gemini request blocked by coordinator (${reservation.reason})`
      );
    }

    // Re-check RPM synchronously after async DB reserve to avoid races under concurrent callers.
    this.pruneWindows(this.nowFn());
    const reserveTs = this.nowFn();
    this.globalTimestamps.push(reserveTs);
    if (feature === 'commentary') {
      this.commentaryTimestamps.push(reserveTs);
    }
    this.inFlight += 1;
    this.attempted += 1;
    this.byFeature[feature] += 1;

    return reservation.quotaDate;
  }

  public async execute(params: GeminiExecuteParams): Promise<string | undefined> {
    const env = getEnv();
    const model = params.model ?? env.GEMINI_MODEL;
    const apiKey = params.apiKey ?? env.GEMINI_API_KEY;

    if (!params.generateContent && !apiKey) {
      throw new GeminiCoordinatorError('MISSING_API_KEY', 'GEMINI_API_KEY is not configured');
    }

    // Commentary never retries immediately inside the coordinator; interactive features allow at most 1 retry on 5xx/network only.
    const maxAttempts = params.feature === 'commentary' ? 1 : 2;
    let lastError: GeminiCoordinatorError | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const quotaDate = await this.acquireSlot(params.feature);
      try {
        let text: string | undefined;
        if (params.generateContent) {
          text = await this.runWithTimeout(
            params.generateContent({
              model,
              systemInstruction: params.systemInstruction,
              contents: params.contents,
              timeoutMs: params.timeoutMs
            }),
            params.timeoutMs
          );
        } else {
          const ai = this.getClient(apiKey!);
          const response = await this.runWithTimeout(
            ai.models.generateContent({
              model,
              contents: params.contents,
              config: {
                systemInstruction: params.systemInstruction,
                temperature: params.temperature ?? 0,
                ...(params.responseSchema
                  ? {
                      responseMimeType: 'application/json',
                      responseSchema: params.responseSchema
                    }
                  : {})
              }
            }),
            params.timeoutMs
          );
          text = response.text;
        }

        this.succeeded += 1;
        this.consecutiveRpm429 = 0;
        void this.store.recordSuccess(quotaDate).catch(() => undefined);
        return text;
      } catch (rawError) {
        const classified = classifyGeminiError(rawError);
        const nowMs = this.nowFn();

        if (classified.category === 'RATE_LIMIT_RPD') {
          this.rateLimit429 += 1;
          const nextReset = getNextPacificMidnightUtc(new Date(nowMs));
          this.dailyBlockedUntilMs = Math.max(this.dailyBlockedUntilMs, nextReset.getTime());
          console.warn(
            `[gemini] category=RATE_LIMIT_RPD feature=${params.feature} suspendedUntil=${nextReset.toISOString()}`
          );
          await this.store
            .record429(quotaDate, { cooldownUntil: null, dailyBlockedUntil: nextReset })
            .catch(() => undefined);
          throw new GeminiCoordinatorError(
            'RATE_LIMIT_RPD',
            'Gemini daily quota exhausted',
            { httpStatus: classified.httpStatus ?? 429 }
          );
        }

        if (classified.category === 'RATE_LIMIT_RPM') {
          this.rateLimit429 += 1;
          const cooldownMs = this.computeRpmCooldownMs(classified.retryDelayMs);
          const cooldownUntil = new Date(nowMs + cooldownMs);
          this.cooldownUntilMs = Math.max(this.cooldownUntilMs, cooldownUntil.getTime());
          console.warn(
            `[gemini] category=RATE_LIMIT_RPM feature=${params.feature} cooldownMs=${cooldownMs}`
          );
          await this.store
            .record429(quotaDate, { cooldownUntil, dailyBlockedUntil: null })
            .catch(() => undefined);
          // Never immediately retry HTTP 429 inside the same call.
          throw new GeminiCoordinatorError(
            'RATE_LIMIT_RPM',
            'Gemini rate limit reached',
            { httpStatus: classified.httpStatus ?? 429, retryDelayMs: cooldownMs }
          );
        }

        console.warn(
          `[gemini] category=${classified.category} feature=${params.feature} attempt=${attempt}/${maxAttempts} status=${classified.httpStatus ?? 'none'}`
        );

        lastError = new GeminiCoordinatorError(
          classified.category,
          classified.category === 'TIMEOUT'
            ? `Gemini request timed out after ${params.timeoutMs}ms (TIMEOUT)`
            : `Gemini request failed (${classified.category})`,
          { httpStatus: classified.httpStatus }
        );

        // Retry ONLY transient 5xx/network failures for interactive features (never 429, AUTH, TIMEOUT, or commentary).
        const retryable =
          classified.category === 'PROVIDER_UNAVAILABLE' &&
          attempt < maxAttempts;

        if (!retryable) {
          throw lastError;
        }

        const delayMs =
          TRANSIENT_RETRY_BASE_MS * Math.pow(2, attempt - 1) +
          Math.round(200 * this.randomFn());
        await this.sleep(delayMs);
      } finally {
        this.inFlight = Math.max(0, this.inFlight - 1);
      }
    }

    throw lastError ?? new GeminiCoordinatorError('PROVIDER_UNAVAILABLE', 'Gemini request failed');
  }

  public getMetrics(): GeminiMetricsSnapshot {
    const env = getEnv();
    const nowMs = this.nowFn();
    this.pruneWindows(nowMs);
    return {
      quotaDatePacific: getPacificQuotaDate(new Date(nowMs)),
      caps: {
        globalRpm: env.GEMINI_APP_RPM_CAP,
        globalDaily: env.GEMINI_APP_DAILY_CAP,
        commentaryRpm: env.COMMENTARY_GEMINI_RPM_CAP,
        commentaryDaily: env.COMMENTARY_GEMINI_DAILY_CAP
      },
      attempted: this.attempted,
      succeeded: this.succeeded,
      budgetRejected: this.budgetRejected,
      rateLimit429: this.rateLimit429,
      byFeature: { ...this.byFeature },
      inFlight: this.inFlight,
      recentGlobalRpmUsed: this.globalTimestamps.length,
      recentCommentaryRpmUsed: this.commentaryTimestamps.length,
      cooldownActive: this.cooldownUntilMs > nowMs,
      cooldownUntil: this.cooldownUntilMs > nowMs ? new Date(this.cooldownUntilMs).toISOString() : null,
      dailyBlocked: this.dailyBlockedUntilMs > nowMs,
      dailyBlockedUntil:
        this.dailyBlockedUntilMs > nowMs ? new Date(this.dailyBlockedUntilMs).toISOString() : null,
      commentaryGeneratedByGemini: this.commentaryGeminiCount,
      commentaryGeneratedByTemplate: this.commentaryTemplateCount
    };
  }
}

let singletonCoordinator: GeminiCoordinator = new GeminiCoordinator();

export function getGeminiCoordinator(): GeminiCoordinator {
  return singletonCoordinator;
}

export function setGeminiCoordinatorForTests(coordinator: GeminiCoordinator): void {
  singletonCoordinator = coordinator;
}

export function resetGeminiCoordinator(): void {
  singletonCoordinator = new GeminiCoordinator();
}
