-- CreateEnum
CREATE TYPE "CommentaryStatus" AS ENUM ('PENDING', 'PROCESSING', 'GENERATED', 'FALLBACK');

-- CreateEnum
CREATE TYPE "CommentarySource" AS ENUM ('GEMINI', 'TEMPLATE');

-- CreateTable
CREATE TABLE "commentaries" (
    "id" UUID NOT NULL,
    "ballId" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "ballSeq" INTEGER NOT NULL,
    "text" TEXT,
    "status" "CommentaryStatus" NOT NULL DEFAULT 'PENDING',
    "generationSource" "CommentarySource",
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastErrorCode" TEXT,
    "claimedAt" TIMESTAMP(3),
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commentaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "commentaries_ballId_key" ON "commentaries"("ballId");

-- CreateIndex
CREATE INDEX "commentaries_matchId_ballSeq_idx" ON "commentaries"("matchId", "ballSeq");

-- CreateIndex
CREATE INDEX "commentaries_status_createdAt_idx" ON "commentaries"("status", "createdAt");

-- CreateIndex
CREATE INDEX "commentaries_status_claimedAt_idx" ON "commentaries"("status", "claimedAt");

-- AddForeignKey
ALTER TABLE "commentaries" ADD CONSTRAINT "commentaries_ballId_fkey" FOREIGN KEY ("ballId") REFERENCES "balls"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commentaries" ADD CONSTRAINT "commentaries_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
