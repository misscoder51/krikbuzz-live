export interface ChatUser {
  id: string;
  name: string;
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  user: ChatUser;
  text: string;
  createdAt: string;
  moderationStatus?: 'APPROVED' | 'FALLBACK_APPROVED';
}

export interface ChatHistoryResponse {
  messages: ChatMessageItem[];
  nextBefore: string | null;
  hasMore: boolean;
}

export interface PostChatResponse {
  message: ChatMessageItem;
}

/**
 * Merges persisted chat history and live WebSocket messages, deduplicating by stable ID
 * and sorting chronologically (oldest -> newest) with ID tie-breaking.
 */
export function mergeAndSortChatMessages(
  existing: readonly ChatMessageItem[],
  incoming: readonly ChatMessageItem[]
): ChatMessageItem[] {
  const byId = new Map<string, ChatMessageItem>();

  for (const msg of existing) {
    byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    const prev = byId.get(msg.id);
    // Preserve moderationStatus if HTTP response already included it while WS payload omitted it.
    byId.set(msg.id, prev && !msg.moderationStatus ? { ...msg, moderationStatus: prev.moderationStatus } : msg);
  }

  return Array.from(byId.values()).sort((a, b) => {
    const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}
