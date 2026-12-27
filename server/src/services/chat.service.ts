import { ChatModerationStatus } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../config/prisma';
import { moderateChatMessage, type ModerateChatOptions } from '../moderation/moderationService';
import { chatRateLimiter, type SlidingWindowRateLimiter } from '../utils/chatRateLimiter';
import { AppError } from '../utils/errors';

export const MAX_CHAT_MESSAGE_LENGTH = 500;
export const DEFAULT_CHAT_HISTORY_LIMIT = 50;
export const MAX_CHAT_HISTORY_LIMIT = 100;

export const postChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text cannot be empty')
    .max(
      MAX_CHAT_MESSAGE_LENGTH,
      `Message text must be at most ${MAX_CHAT_MESSAGE_LENGTH} characters`
    )
});

export type PostChatInput = z.infer<typeof postChatSchema>;

export interface ChatMessageView {
  id: string;
  matchId: string;
  user: {
    id: string;
    name: string;
  };
  text: string;
  createdAt: string;
  moderationStatus: 'APPROVED' | 'FALLBACK_APPROVED';
}

export interface ChatHistoryResponse {
  messages: ChatMessageView[];
  nextBefore: string | null;
  hasMore: boolean;
}

export interface PostChatResult {
  message: ChatMessageView;
}

export class ChatRateLimitError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(
      429,
      'RATE_LIMITED',
      `Rate limit exceeded: maximum 5 messages per 10 seconds. Try again in ${retryAfterSeconds}s.`
    );
    this.name = 'ChatRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
    // Restore subclass prototype after AppError sets its own prototype.
    Object.setPrototypeOf(this, ChatRateLimitError.prototype);
  }
}

export interface PostChatOptions {
  rateLimiter?: SlidingWindowRateLimiter;
  moderationOptions?: ModerateChatOptions;
  now?: number;
}

let onChatMessageCommitted: ((message: ChatMessageView) => void) | null = null;

/**
 * Registers a post-commit listener invoked ONLY after an approved chat message
 * has been persisted to PostgreSQL. Broadcast errors never undo persistence.
 */
export function setChatBroadcastListener(
  listener: ((message: ChatMessageView) => void) | null
): void {
  onChatMessageCommitted = listener;
}

function toChatMessageView(row: {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  moderationStatus: ChatModerationStatus;
  createdAt: Date;
  user: { id: string; name: string };
}): ChatMessageView {
  return {
    id: row.id,
    matchId: row.matchId,
    user: {
      id: row.user.id,
      name: row.user.name
    },
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    moderationStatus: row.moderationStatus
  };
}

/**
 * Required processing order:
 *   1. Authentication (enforced by requireAuth middleware)
 *   2. Request validation (enforced by validateBody(postChatSchema))
 *   3. Match validation
 *   4. Per-user sliding-window rate limiting (5 msgs / 10s / user, BEFORE LLM!)
 *   5. AI moderation (with deterministic fallback if LLM unavailable)
 *   6. Persist approved message in PostgreSQL
 *   7. Broadcast persisted message ONLY after DB commit succeeds
 */
export async function postChatMessage(
  matchId: string,
  userId: string,
  input: PostChatInput,
  options: PostChatOptions = {}
): Promise<PostChatResult> {
  const prisma = getPrisma();
  const limiter = options.rateLimiter ?? chatRateLimiter;

  // Step 3: Validate match exists.
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  // Step 4: Rate limit strictly by authenticated userId BEFORE invoking the LLM.
  // Rejected abusive messages still consume quota.
  const limitResult = limiter.consume(userId, options.now);
  if (!limitResult.allowed) {
    throw new ChatRateLimitError(limitResult.retryAfterSeconds);
  }

  // Steps 5 & 6: Moderate (LLM -> fail-closed fallback if unavailable).
  // Never persist or broadcast rejected or unverified messages.
  const moderation = await moderateChatMessage(input.text, options.moderationOptions);
  if (!moderation.allowed) {
    if (moderation.status === 'UNAVAILABLE') {
      throw new AppError(
        503,
        'MODERATION_UNAVAILABLE',
        'Chat moderation is temporarily unavailable. Please try again shortly.'
      );
    }
    throw new AppError(
      422,
      'MESSAGE_REJECTED',
      'Your message was rejected by moderation for violating community guidelines'
    );
  }

  // Step 7: Persist approved message before broadcasting.
  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text: input.text,
      moderationStatus: ChatModerationStatus.APPROVED,
      moderationCategory: moderation.category
    },
    select: {
      id: true,
      matchId: true,
      userId: true,
      text: true,
      moderationStatus: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  const view = toChatMessageView(created);

  // Step 8: Broadcast ONLY after DB write commits. Never undo persistence on broadcast error.
  if (onChatMessageCommitted) {
    try {
      onChatMessageCommitted(view);
    } catch (broadcastError) {
      console.error(
        '[chat] Post-commit broadcast listener failed:',
        broadcastError instanceof Error ? broadcastError.message : broadcastError
      );
    }
  }

  return { message: view };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseChatHistoryQuery(query: { limit?: unknown; before?: unknown }): {
  limit: number;
  before: string | null;
} {
  let limit = DEFAULT_CHAT_HISTORY_LIMIT;
  if (query.limit !== undefined) {
    if (typeof query.limit !== 'string' || !/^\d+$/.test(query.limit.trim())) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Query parameter "limit" must be an integer between 1 and ${MAX_CHAT_HISTORY_LIMIT}`
      );
    }
    const parsed = Number(query.limit.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_CHAT_HISTORY_LIMIT) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Query parameter "limit" must be an integer between 1 and ${MAX_CHAT_HISTORY_LIMIT}`
      );
    }
    limit = parsed;
  }

  let before: string | null = null;
  if (query.before !== undefined) {
    if (typeof query.before !== 'string' || !UUID_REGEX.test(query.before.trim())) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Query parameter "before" must be a valid UUID');
    }
    before = query.before.trim();
  }

  return { limit, before };
}

/**
 * Supplemental GET endpoint returning bounded, chronological persisted chat history.
 */
export async function getChatHistory(
  matchId: string,
  limit: number = DEFAULT_CHAT_HISTORY_LIMIT,
  before: string | null = null
): Promise<ChatHistoryResponse> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  let beforeFilter:
    | { OR: Array<{ createdAt: { lt: Date } } | { createdAt: Date; id: { lt: string } }> }
    | undefined;

  if (before) {
    const anchor = await prisma.chatMessage.findUnique({
      where: { id: before },
      select: { id: true, matchId: true, createdAt: true }
    });
    if (anchor && anchor.matchId === matchId) {
      beforeFilter = {
        OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } }
        ]
      };
    } else {
      return { messages: [], nextBefore: null, hasMore: false };
    }
  }

  // Fetch limit + 1 newest-first so we know whether older pages exist without scanning the table.
  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      ...(beforeFilter ?? {})
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      id: true,
      matchId: true,
      userId: true,
      text: true,
      moderationStatus: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          name: true
        }
      }
    }
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  // Reverse back into chronological display order (oldest -> newest).
  page.reverse();

  return {
    messages: page.map(toChatMessageView),
    nextBefore: hasMore && page.length > 0 ? page[0].id : null,
    hasMore
  };
}
