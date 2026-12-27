import type { ChatMessageItem } from '../types/chat';

interface ChatMessageProps {
  message: ChatMessageItem;
  isOwnMessage?: boolean;
}

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatMessage({ message, isOwnMessage = false }: ChatMessageProps) {
  return (
    <li
      className={`rounded-lg border px-3 py-2 text-sm ${
        isOwnMessage
          ? 'border-emerald-500/30 bg-emerald-500/10'
          : 'border-slate-800 bg-slate-950/70'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-200">
          {message.user.name}
          {isOwnMessage && <span className="ml-1.5 text-[10px] text-emerald-300">(You)</span>}
        </span>
        <time dateTime={message.createdAt} className="text-slate-500">
          {formatTime(message.createdAt)}
        </time>
      </div>
      <p className="mt-1 break-words text-slate-100">{message.text}</p>
    </li>
  );
}
