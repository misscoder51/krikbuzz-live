-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('LIVE', 'PAUSED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('WIDE', 'NO_BALL');

-- CreateEnum
CREATE TYPE "WicketType" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT');

-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "teamA" TEXT NOT NULL,
    "teamB" TEXT NOT NULL,
    "oversPerInnings" INTEGER NOT NULL DEFAULT 5,
    "totalInnings" INTEGER NOT NULL DEFAULT 2,
    "cycleId" INTEGER NOT NULL DEFAULT 1,
    "currentInnings" INTEGER NOT NULL DEFAULT 1,
    "currentOver" INTEGER NOT NULL DEFAULT 1,
    "legalBallsInOver" INTEGER NOT NULL DEFAULT 0,
    "deliveryIndex" INTEGER NOT NULL DEFAULT 0,
    "scriptPosition" INTEGER NOT NULL DEFAULT 0,
    "currentStriker" TEXT NOT NULL,
    "currentNonStriker" TEXT NOT NULL,
    "currentBowler" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'LIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "balls" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycleId" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "deliveryNumber" INTEGER NOT NULL,
    "legalBallNumber" INTEGER,
    "striker" TEXT NOT NULL,
    "nonStriker" TEXT NOT NULL,
    "bowler" TEXT NOT NULL,
    "batterRuns" INTEGER NOT NULL,
    "extraRuns" INTEGER NOT NULL,
    "totalRuns" INTEGER NOT NULL,
    "extraType" "ExtraType",
    "isLegal" BOOLEAN NOT NULL,
    "isWicket" BOOLEAN NOT NULL DEFAULT false,
    "wicketType" "WicketType",
    "dismissedBatter" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "balls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "balls_seq_key" ON "balls"("seq");

-- CreateIndex
CREATE INDEX "balls_matchId_seq_idx" ON "balls"("matchId", "seq");

-- CreateIndex
CREATE INDEX "balls_matchId_cycleId_innings_seq_idx" ON "balls"("matchId", "cycleId", "innings", "seq");

-- AddForeignKey
ALTER TABLE "balls" ADD CONSTRAINT "balls_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
