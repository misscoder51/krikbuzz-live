-- CreateEnum
CREATE TYPE "PredictionBucket" AS ENUM ('0-5', '6-10', '11+');

-- CreateTable
CREATE TABLE "predictions" (
    "id" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "cycleId" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "actualRuns" INTEGER,
    "scoredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "predictions_matchId_cycleId_innings_overNumber_idx" ON "predictions"("matchId", "cycleId", "innings", "overNumber");

-- CreateIndex
CREATE INDEX "predictions_matchId_cycleId_userId_idx" ON "predictions"("matchId", "cycleId", "userId");

-- CreateIndex
CREATE INDEX "predictions_userId_matchId_cycleId_idx" ON "predictions"("userId", "matchId", "cycleId");

-- CreateIndex
CREATE UNIQUE INDEX "predictions_userId_matchId_cycleId_innings_overNumber_key" ON "predictions"("userId", "matchId", "cycleId", "innings", "overNumber");

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
