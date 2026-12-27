import { getPrisma } from '../config/prisma';
import { getPacificQuotaDate } from './quotaTime';

export type GeminiFeature = 'moderation' | 'ask' | 'commentary';

export interface PersistentQuotaRow {
  quotaDate: string;
  totalRequests: number;
  moderationRequests: number;
  askRequests: number;
  commentaryRequests: number;
  rateLimit429Count: number;
  succeededCount: number;
  budgetRejectedCount: number;
  dailyBlockedUntil: Date | null;
  cooldownUntil: Date | null;
}

export interface ReserveDailyParams {
  feature: GeminiFeature;
  now: Date;
  globalDailyCap: number;
  commentaryDailyCap: number;
}

export type ReserveDailyResult =
  | { allowed: true; quotaDate: string; totalRequests: number; featureRequests: number }
  | {
      allowed: false;
      reason: 'COOLDOWN_ACTIVE' | 'RATE_LIMIT_RPD' | 'BUDGET_EXHAUSTED';
      blockedUntil: Date | null;
      quotaDate: string;
    };

export interface GeminiQuotaStore {
  reserveDaily(params: ReserveDailyParams): Promise<ReserveDailyResult>;
  recordSuccess(quotaDate: string): Promise<void>;
  record429(quotaDate: string, params: { cooldownUntil: Date | null; dailyBlockedUntil: Date | null }): Promise<void>;
  recordBudgetRejection(quotaDate: string): Promise<void>;
  getRow(quotaDate: string): Promise<PersistentQuotaRow | null>;
}

/**
 * PostgreSQL-backed daily quota store using `SELECT ... FOR UPDATE` inside a transaction
 * so concurrent requests can never double-reserve remaining budget and daily usage
 * survives Railway restarts.
 */
export class PrismaGeminiQuotaStore implements GeminiQuotaStore {
  public async reserveDaily(params: ReserveDailyParams): Promise<ReserveDailyResult> {
    const prisma = getPrisma();
    const quotaDate = getPacificQuotaDate(params.now);

    return prisma.$transaction(async (tx) => {
      // Ensure today's row exists idempotently before acquiring the exclusive row lock.
      await tx.$executeRaw`
        INSERT INTO "gemini_quota_usage" ("quotaDate", "updatedAt")
        VALUES (${quotaDate}, ${params.now})
        ON CONFLICT ("quotaDate") DO NOTHING
      `;

      const lockedRows = await tx.$queryRaw<PersistentQuotaRow[]>`
        SELECT
          "quotaDate",
          "totalRequests",
          "moderationRequests",
          "askRequests",
          "commentaryRequests",
          "rateLimit429Count",
          "succeededCount",
          "budgetRejectedCount",
          "dailyBlockedUntil",
          "cooldownUntil"
        FROM "gemini_quota_usage"
        WHERE "quotaDate" = ${quotaDate}
        FOR UPDATE
      `;

      const row = lockedRows[0];
      if (!row) {
        return {
          allowed: false,
          reason: 'BUDGET_EXHAUSTED',
          blockedUntil: null,
          quotaDate
        };
      }

      if (row.dailyBlockedUntil && row.dailyBlockedUntil.getTime() > params.now.getTime()) {
        await tx.$executeRaw`
          UPDATE "gemini_quota_usage"
          SET "budgetRejectedCount" = "budgetRejectedCount" + 1, "updatedAt" = ${params.now}
          WHERE "quotaDate" = ${quotaDate}
        `;
        return {
          allowed: false,
          reason: 'RATE_LIMIT_RPD',
          blockedUntil: row.dailyBlockedUntil,
          quotaDate
        };
      }

      if (row.cooldownUntil && row.cooldownUntil.getTime() > params.now.getTime()) {
        await tx.$executeRaw`
          UPDATE "gemini_quota_usage"
          SET "budgetRejectedCount" = "budgetRejectedCount" + 1, "updatedAt" = ${params.now}
          WHERE "quotaDate" = ${quotaDate}
        `;
        return {
          allowed: false,
          reason: 'COOLDOWN_ACTIVE',
          blockedUntil: row.cooldownUntil,
          quotaDate
        };
      }

      const globalCapExhausted = row.totalRequests >= params.globalDailyCap;
      const commentaryCapExhausted =
        params.feature === 'commentary' &&
        row.commentaryRequests >= params.commentaryDailyCap;

      if (globalCapExhausted || commentaryCapExhausted) {
        await tx.$executeRaw`
          UPDATE "gemini_quota_usage"
          SET "budgetRejectedCount" = "budgetRejectedCount" + 1, "updatedAt" = ${params.now}
          WHERE "quotaDate" = ${quotaDate}
        `;
        return {
          allowed: false,
          reason: 'BUDGET_EXHAUSTED',
          blockedUntil: null,
          quotaDate
        };
      }

      if (params.feature === 'moderation') {
        await tx.$executeRaw`
          UPDATE "gemini_quota_usage"
          SET
            "totalRequests" = "totalRequests" + 1,
            "moderationRequests" = "moderationRequests" + 1,
            "updatedAt" = ${params.now}
          WHERE "quotaDate" = ${quotaDate}
        `;
        return {
          allowed: true,
          quotaDate,
          totalRequests: row.totalRequests + 1,
          featureRequests: row.moderationRequests + 1
        };
      }

      if (params.feature === 'ask') {
        await tx.$executeRaw`
          UPDATE "gemini_quota_usage"
          SET
            "totalRequests" = "totalRequests" + 1,
            "askRequests" = "askRequests" + 1,
            "updatedAt" = ${params.now}
          WHERE "quotaDate" = ${quotaDate}
        `;
        return {
          allowed: true,
          quotaDate,
          totalRequests: row.totalRequests + 1,
          featureRequests: row.askRequests + 1
        };
      }

      await tx.$executeRaw`
        UPDATE "gemini_quota_usage"
        SET
          "totalRequests" = "totalRequests" + 1,
          "commentaryRequests" = "commentaryRequests" + 1,
          "updatedAt" = ${params.now}
        WHERE "quotaDate" = ${quotaDate}
      `;
      return {
        allowed: true,
        quotaDate,
        totalRequests: row.totalRequests + 1,
        featureRequests: row.commentaryRequests + 1
      };
    });
  }

  public async recordSuccess(quotaDate: string): Promise<void> {
    const prisma = getPrisma();
    const now = new Date();
    await prisma.$executeRaw`
      UPDATE "gemini_quota_usage"
      SET "succeededCount" = "succeededCount" + 1, "updatedAt" = ${now}
      WHERE "quotaDate" = ${quotaDate}
    `;
  }

  public async record429(
    quotaDate: string,
    params: { cooldownUntil: Date | null; dailyBlockedUntil: Date | null }
  ): Promise<void> {
    const prisma = getPrisma();
    const now = new Date();
    await prisma.$executeRaw`
      INSERT INTO "gemini_quota_usage" ("quotaDate", "updatedAt")
      VALUES (${quotaDate}, ${now})
      ON CONFLICT ("quotaDate") DO NOTHING
    `;
    await prisma.$executeRaw`
      UPDATE "gemini_quota_usage"
      SET
        "rateLimit429Count" = "rateLimit429Count" + 1,
        "cooldownUntil" = CASE
          WHEN ${params.cooldownUntil}::timestamp IS NULL THEN "cooldownUntil"
          WHEN "cooldownUntil" IS NULL OR "cooldownUntil" < ${params.cooldownUntil}::timestamp
            THEN ${params.cooldownUntil}::timestamp
          ELSE "cooldownUntil"
        END,
        "dailyBlockedUntil" = CASE
          WHEN ${params.dailyBlockedUntil}::timestamp IS NULL THEN "dailyBlockedUntil"
          WHEN "dailyBlockedUntil" IS NULL OR "dailyBlockedUntil" < ${params.dailyBlockedUntil}::timestamp
            THEN ${params.dailyBlockedUntil}::timestamp
          ELSE "dailyBlockedUntil"
        END,
        "updatedAt" = ${now}
      WHERE "quotaDate" = ${quotaDate}
    `;
  }

  public async recordBudgetRejection(quotaDate: string): Promise<void> {
    const prisma = getPrisma();
    const now = new Date();
    await prisma.$executeRaw`
      INSERT INTO "gemini_quota_usage" ("quotaDate", "updatedAt")
      VALUES (${quotaDate}, ${now})
      ON CONFLICT ("quotaDate") DO NOTHING
    `;
    await prisma.$executeRaw`
      UPDATE "gemini_quota_usage"
      SET "budgetRejectedCount" = "budgetRejectedCount" + 1, "updatedAt" = ${now}
      WHERE "quotaDate" = ${quotaDate}
    `;
  }

  public async getRow(quotaDate: string): Promise<PersistentQuotaRow | null> {
    const prisma = getPrisma();
    const rows = await prisma.$queryRaw<PersistentQuotaRow[]>`
      SELECT
        "quotaDate",
        "totalRequests",
        "moderationRequests",
        "askRequests",
        "commentaryRequests",
        "rateLimit429Count",
        "succeededCount",
        "budgetRejectedCount",
        "dailyBlockedUntil",
        "cooldownUntil"
      FROM "gemini_quota_usage"
      WHERE "quotaDate" = ${quotaDate}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }
}

export const defaultPrismaQuotaStore = new PrismaGeminiQuotaStore();

/**
 * In-memory quota store strictly for deterministic unit tests and simulations.
 * Production always uses `defaultPrismaQuotaStore` backed by PostgreSQL.
 */
export class InMemoryGeminiQuotaStore implements GeminiQuotaStore {
  public readonly rows = new Map<string, PersistentQuotaRow>();

  private ensureRow(quotaDate: string): PersistentQuotaRow {
    let row = this.rows.get(quotaDate);
    if (!row) {
      row = {
        quotaDate,
        totalRequests: 0,
        moderationRequests: 0,
        askRequests: 0,
        commentaryRequests: 0,
        rateLimit429Count: 0,
        succeededCount: 0,
        budgetRejectedCount: 0,
        dailyBlockedUntil: null,
        cooldownUntil: null
      };
      this.rows.set(quotaDate, row);
    }
    return row;
  }

  public async reserveDaily(params: ReserveDailyParams): Promise<ReserveDailyResult> {
    const quotaDate = getPacificQuotaDate(params.now);
    const row = this.ensureRow(quotaDate);

    if (row.dailyBlockedUntil && row.dailyBlockedUntil.getTime() > params.now.getTime()) {
      row.budgetRejectedCount += 1;
      return {
        allowed: false,
        reason: 'RATE_LIMIT_RPD',
        blockedUntil: row.dailyBlockedUntil,
        quotaDate
      };
    }

    if (row.cooldownUntil && row.cooldownUntil.getTime() > params.now.getTime()) {
      row.budgetRejectedCount += 1;
      return {
        allowed: false,
        reason: 'COOLDOWN_ACTIVE',
        blockedUntil: row.cooldownUntil,
        quotaDate
      };
    }

    const globalExhausted = row.totalRequests >= params.globalDailyCap;
    const commentaryExhausted =
      params.feature === 'commentary' && row.commentaryRequests >= params.commentaryDailyCap;

    if (globalExhausted || commentaryExhausted) {
      row.budgetRejectedCount += 1;
      return { allowed: false, reason: 'BUDGET_EXHAUSTED', blockedUntil: null, quotaDate };
    }

    row.totalRequests += 1;
    if (params.feature === 'moderation') {
      row.moderationRequests += 1;
      return { allowed: true, quotaDate, totalRequests: row.totalRequests, featureRequests: row.moderationRequests };
    }
    if (params.feature === 'ask') {
      row.askRequests += 1;
      return { allowed: true, quotaDate, totalRequests: row.totalRequests, featureRequests: row.askRequests };
    }
    row.commentaryRequests += 1;
    return { allowed: true, quotaDate, totalRequests: row.totalRequests, featureRequests: row.commentaryRequests };
  }

  public async recordSuccess(quotaDate: string): Promise<void> {
    this.ensureRow(quotaDate).succeededCount += 1;
  }

  public async record429(
    quotaDate: string,
    params: { cooldownUntil: Date | null; dailyBlockedUntil: Date | null }
  ): Promise<void> {
    const row = this.ensureRow(quotaDate);
    row.rateLimit429Count += 1;
    if (params.cooldownUntil && (!row.cooldownUntil || row.cooldownUntil < params.cooldownUntil)) {
      row.cooldownUntil = params.cooldownUntil;
    }
    if (
      params.dailyBlockedUntil &&
      (!row.dailyBlockedUntil || row.dailyBlockedUntil < params.dailyBlockedUntil)
    ) {
      row.dailyBlockedUntil = params.dailyBlockedUntil;
    }
  }

  public async recordBudgetRejection(quotaDate: string): Promise<void> {
    this.ensureRow(quotaDate).budgetRejectedCount += 1;
  }

  public async getRow(quotaDate: string): Promise<PersistentQuotaRow | null> {
    const row = this.rows.get(quotaDate);
    return row ? { ...row } : null;
  }
}
