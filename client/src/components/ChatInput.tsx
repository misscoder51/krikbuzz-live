import { FormEvent, useState } from 'react';

const MAX_CHAT_LENGTH = 500;

interface ChatInputProps {
  disabled: boolean;
  sending: boolean;
  placeholder?: string;
  onSend: (text: string) => Promise<boolean>;
}

export function ChatInput({
  disabled,
  sending,
  placeholder = 'Share your reaction...',
  onSend
}: ChatInputProps) {
  const [text, setText] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || disabled || sending) {
      return;
    }

    const ok = await onSend(trimmed);
    if (ok) {
      setText('');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="fan-chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="fan-chat-input"
          type="text"
          maxLength={MAX_CHAT_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={placeholder}
          disabled={disabled || sending}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={disabled || sending || text.trim().length === 0}
          className="shrink-0 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? 'Sending...' : 'Send'}
        </button>
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500">
        <span>Messages are moderated automatically before publishing.</span>
        <span className="tabular-nums">
          {text.length}/{MAX_CHAT_LENGTH}
        </span>
      </div>
    </form>
  );
}
