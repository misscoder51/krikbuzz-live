import type { ChatMessageItem } from '../types/chat';
import { ChatMessage } from './ChatMessage';

interface ChatMessageListProps {
  messages: ChatMessageItem[];
  currentUserId?: string | null;
  loading?: boolean;
}

export function ChatMessageList({
  messages,
  currentUserId = null,
  loading = false
}: ChatMessageListProps) {
  if (loading) {
    return <p className="py-6 text-center text-sm text-slate-400">Loading fan chat...</p>;
  }

  if (messages.length === 0) {
    return (
      <p className="rounded-lg border border-slate-800 bg-slate-950/50 px-4 py-6 text-center text-sm text-slate-400">
        No messages yet. Cheer for your team to start the conversation!
      </p>
    );
  }

  return (
    <ul
      aria-label="Live fan chat messages"
      className="max-h-72 space-y-2 overflow-y-auto pr-1"
    >
      {messages.map((message) => (
        <ChatMessage
          key={message.id}
          message={message}
          isOwnMessage={currentUserId === message.user.id}
        />
      ))}
    </ul>
  );
}
