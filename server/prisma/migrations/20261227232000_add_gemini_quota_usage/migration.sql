-- CreateTable
CREATE TABLE "gemini_quota_usage" (
    "quotaDate" TEXT NOT NULL,
    "totalRequests" INTEGER NOT NULL DEFAULT 0,
    "moderationRequests" INTEGER NOT NULL DEFAULT 0,
    "askRequests" INTEGER NOT NULL DEFAULT 0,
    "commentaryRequests" INTEGER NOT NULL DEFAULT 0,
    "rateLimit429Count" INTEGER NOT NULL DEFAULT 0,
    "succeededCount" INTEGER NOT NULL DEFAULT 0,
    "budgetRejectedCount" INTEGER NOT NULL DEFAULT 0,
    "dailyBlockedUntil" TIMESTAMP(3),
    "cooldownUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gemini_quota_usage_pkey" PRIMARY KEY ("quotaDate")
);
