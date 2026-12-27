import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../services/authApi';
import { fetchChatHistory, postChatMessageRequest } from '../services/chatApi';
import type { ConnectionState } from '../services/matchWebSocket';
import type { AuthUser } from '../types/auth';
import { mergeAndSortChatMessages, type ChatMessageItem } from '../types/chat';
import { ChatInput } from './ChatInput';
import { ChatMessageList } from './ChatMessageList';

interface ChatPanelProps {
  matchId: string;
  user: AuthUser | null;
  token: string | null;
  connectionState: ConnectionState;
  incomingMessage?: ChatMessageItem | null;
  refreshSignal?: number;
  onAuthExpired?: () => void;
}

type FeedbackState =
  | { kind: 'success'; text: string }
  | { kind: 'moderation'; text: string }
  | { kind: 'rate_limit'; text: string }
  | { kind: 'error'; text: string }
  | null;

export function ChatPanel({
  matchId,
  user,
  token,
  connectionState,
  incomingMessage = null,
  refreshSignal = 0,
  onAuthExpired
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState>(null);

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    try {
      const history = await fetchChatHistory(matchId, 50);
      setMessages((prev) => mergeAndSortChatMessages(prev, history.messages));
    } catch {
      setHistoryError('Chat history is temporarily unavailable. Please try again shortly.');
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshSignal]);

  useEffect(() => {
    if (!incomingMessage || incomingMessage.matchId !== matchId) {
      return;
    }
    setMessages((prev) => mergeAndSortChatMessages(prev, [incomingMessage]));
  }, [incomingMessage, matchId]);

  const handleSend = async (text: string): Promise<boolean> => {
    if (!token || !user) {
      return false;
    }

    setSending(true);
    setFeedback(null);
    try {
      const result = await postChatMessageRequest(matchId, token, text);
      // Deduplicate against incoming WebSocket echo using stable message ID.
      setMessages((prev) => mergeAndSortChatMessages(prev, [result.message]));
      setFeedback({ kind: 'success', text: 'Message sent.' });
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          onAuthExpired?.();
          setFeedback({
            kind: 'error',
            text: 'Your session has expired. Please sign in again to chat.'
          });
          return false;
        }
        if (err.status === 422) {
          setFeedback({
            kind: 'moderation',
            text: err.message || 'Your message was rejected by moderation.'
          });
          return false;
        }
        if (err.status === 429) {
          setFeedback({
            kind: 'rate_limit',
            text: err.message || 'Rate limit reached: max 5 messages per 10 seconds.'
          });
          return false;
        }
        if (err.status === 503) {
          setFeedback({
            kind: 'error',
            text:
              err.message ||
              'Moderation service is temporarily unavailable. Please try again shortly.'
          });
          return false;
        }
      }
      setFeedback({
        kind: 'error',
        text: 'Chat is temporarily unavailable. Please try again.'
      });
      return false;
    } finally {
      setSending(false);
    }
  };

  const feedbackClass =
    feedback?.kind === 'success'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
      : feedback?.kind === 'moderation'
        ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
        : feedback?.kind === 'rate_limit'
          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          : 'border-slate-600 bg-slate-800/80 text-slate-200';

  const statusLabel =
    connectionState === 'CONNECTED'
      ? 'Live'
      : connectionState === 'RECONNECTING'
        ? 'Reconnecting...'
        : connectionState === 'CONNECTING'
          ? 'Connecting...'
          : 'Disconnected';

  const statusBadgeClass =
    connectionState === 'CONNECTED'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : connectionState === 'RECONNECTING' || connectionState === 'CONNECTING'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-300';

  return (
    <section
      aria-labelledby="fan-chat-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="fan-chat-heading" className="text-lg font-semibold text-white">
            Live Fan Chat
          </h2>
          <p className="text-xs text-slate-400">
            Moderated community chat · max 5 messages per 10s
          </p>
        </div>

        <span
          aria-live="polite"
          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusBadgeClass}`}
        >
          {statusLabel}
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {historyError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <span>{historyError}</span>
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="font-semibold underline hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
            >
              Retry
            </button>
          </div>
        )}

        <ChatMessageList
          messages={messages}
          currentUserId={user?.id ?? null}
          loading={loading}
        />

        {feedback && (
          <div
            role={feedback.kind === 'success' ? 'status' : 'alert'}
            className={`rounded-lg border px-3 py-2 text-xs ${feedbackClass}`}
          >
            {feedback.text}
          </div>
        )}

        {user && token ? (
          <ChatInput
            disabled={false}
            sending={sending}
            onSend={handleSend}
          />
        ) : (
          <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-400">
            <span>Sign in to join the live fan chat.</span>
            <a
              href="#account"
              className="font-semibold text-emerald-300 underline hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Go to Sign in
            </a>
          </p>
        )}
      </div>
    </section>
  );
}
