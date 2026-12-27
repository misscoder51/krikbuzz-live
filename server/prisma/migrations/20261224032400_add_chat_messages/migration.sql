-- CreateEnum
CREATE TYPE "ChatModerationStatus" AS ENUM ('APPROVED', 'FALLBACK_APPROVED');

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "moderationStatus" "ChatModerationStatus" NOT NULL,
    "moderationCategory" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_messages_matchId_createdAt_idx" ON "chat_messages"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "chat_messages_userId_createdAt_idx" ON "chat_messages"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "matches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
