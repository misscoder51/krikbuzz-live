import { useCallback, useEffect, useRef, useState } from 'react';
import { AskMatchPanel } from '../components/AskMatchPanel';
import { AuthCard } from '../components/AuthCard';
import { ChatPanel } from '../components/ChatPanel';
import { CommentaryFeed } from '../components/CommentaryFeed';
import { Header } from '../components/Header';
import { Leaderboard } from '../components/Leaderboard';
import { LiveScoreboard } from '../components/LiveScoreboard';
import { PredictionPanel } from '../components/PredictionPanel';
import { UserSessionPanel } from '../components/UserSessionPanel';
import { useAuth } from '../hooks/useAuth';
import {
  DEFAULT_RECENT_BALLS_TAIL,
  fetchMatches,
  fetchRecentMatchBallsTail
} from '../services/matchApi';
import {
  MatchWebSocketClient,
  type BallEvent,
  type ConnectionState
} from '../services/matchWebSocket';
import type { ChatMessageItem } from '../types/chat';
import type { CommentaryEntry } from '../types/commentary';
import { mergeAndSortBalls, type MatchBallItem, type MatchListItem } from '../types/match';

const DEMO_MATCH_ID = 'demo';
const FALLBACK_REFRESH_DEBOUNCE_MS = 250;

export function HomePage() {
  const { session, user, loading, error, clearError, login, signup, logout } = useAuth();

  const [match, setMatch] = useState<MatchListItem | null>(null);
  const [recentBalls, setRecentBalls] = useState<MatchBallItem[]>([]);
  const [matchLoading, setMatchLoading] = useState(true);
  const [matchError, setMatchError] = useState<string | null>(null);

  const [refreshSignal, setRefreshSignal] = useState(0);
  const [chatRefreshSignal, setChatRefreshSignal] = useState(0);
  const [commentaryRefreshSignal, setCommentaryRefreshSignal] = useState(0);
  const [connectionState, setConnectionState] = useState<ConnectionState>('CONNECTING');
  const [lastBallSeq, setLastBallSeq] = useState(0);
  const [incomingChatMessage, setIncomingChatMessage] = useState<ChatMessageItem | null>(null);
  const [incomingCommentary, setIncomingCommentary] = useState<CommentaryEntry | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const lastCycleRef = useRef<number | null>(null);
  const highestSnapshotSeqRef = useRef<number>(0);
  const hasSeenInitialConnectRef = useRef(false);
  const prevConnectionStateRef = useRef<ConnectionState>('CONNECTING');
  const fallbackRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsClientRef = useRef<MatchWebSocketClient | null>(null);

  const bumpRefresh = useCallback(() => {
    setRefreshSignal((prev) => prev + 1);
  }, []);

  const clearFallbackRefreshTimer = useCallback(() => {
    if (fallbackRefreshTimerRef.current !== null) {
      clearTimeout(fallbackRefreshTimerRef.current);
      fallbackRefreshTimerRef.current = null;
    }
  }, []);

  /**
   * Loads the authoritative scoreboard snapshot FIRST, then (when requested) fetches
   * up to `tail` recent deliveries strictly bounded by `beforeSeq = snapshot.lastBallSeq`.
   * Returns the exact snapshot watermark (`lastBallSeq`) so the WebSocket replays only `seq > watermark`.
   */
  const loadScoreboardSnapshot = useCallback(
    async (options: { includeTail?: boolean; isInitialBootstrap?: boolean } = {}): Promise<number | null> => {
      const { includeTail = false, isInitialBootstrap = false } = options;
      setMatchError(null);
      try {
        const matchesRes = await fetchMatches();
        const target =
          matchesRes.matches.find((item) => item.id === DEMO_MATCH_ID) ??
          matchesRes.matches[0] ??
          null;

        if (!target) {
          setMatch(null);
          return null;
        }

        const watermarkSeq =
          typeof target.lastBallSeq === 'number' &&
          Number.isSafeInteger(target.lastBallSeq) &&
          target.lastBallSeq >= 0
            ? target.lastBallSeq
            : null;

        // Avoid regressing the scoreboard if a newer live WS snapshot arrived while HTTP was in flight.
        if (
          !isInitialBootstrap &&
          watermarkSeq !== null &&
          watermarkSeq < highestSnapshotSeqRef.current
        ) {
          return highestSnapshotSeqRef.current;
        }

        setMatch(target);
        if (lastCycleRef.current !== null && target.cycleId !== lastCycleRef.current) {
          bumpRefresh();
        }
        lastCycleRef.current = target.cycleId;

        if (watermarkSeq !== null && watermarkSeq > highestSnapshotSeqRef.current) {
          highestSnapshotSeqRef.current = watermarkSeq;
        }

        if (includeTail) {
          if (watermarkSeq === 0) {
            setRecentBalls([]);
          } else {
            const tailRes = await fetchRecentMatchBallsTail(
              target.id,
              DEFAULT_RECENT_BALLS_TAIL,
              watermarkSeq
            );
            if (tailRes.balls.length > 0) {
              setRecentBalls((prev) => mergeAndSortBalls(prev, tailRes.balls));
            }
          }
        }

        // Advance WS checkpoint ONLY to the snapshot watermark (never past balls not in the snapshot).
        return watermarkSeq;
      } catch (err) {
        setMatchError(
          err instanceof Error ? err.message : 'Unable to reach live scoreboard service.'
        );
        return null;
      } finally {
        setMatchLoading(false);
      }
    },
    [bumpRefresh]
  );

  // Coalesced fallback HTTP refresh used only if legacy/replayed ball events omit `scoreboard`.
  const scheduleCoalescedFallbackRefresh = useCallback(() => {
    if (fallbackRefreshTimerRef.current !== null) {
      return;
    }
    fallbackRefreshTimerRef.current = setTimeout(() => {
      fallbackRefreshTimerRef.current = null;
      void loadScoreboardSnapshot({ includeTail: false });
    }, FALLBACK_REFRESH_DEBOUNCE_MS);
  }, [loadScoreboardSnapshot]);

  const handleManualScoreRetry = useCallback(() => {
    setMatchLoading((prev) => (match ? prev : true));
    void loadScoreboardSnapshot({ includeTail: true }).then((watermarkSeq) => {
      if (watermarkSeq !== null) {
        wsClientRef.current?.advanceLastSeq(watermarkSeq);
      }
    });
  }, [loadScoreboardSnapshot, match]);

  const handleAuthExpired = useCallback(() => {
    setSessionNotice('Your session expired. Please sign in again to continue.');
  }, []);

  useEffect(() => {
    if (user) {
      setSessionNotice(null);
    }
  }, [user]);

  // Single race-free watermark initialization:
  // 1. Fetch authoritative scoreboard snapshot -> read exact `lastBallSeq` watermark.
  // 2. Fetch recent 30 balls strictly bounded by `beforeSeq=lastBallSeq`.
  // 3. Advance WS checkpoint to EXACTLY `lastBallSeq` (never `tailMaxSeq`).
  // 4. Connect WS so every ball committed after the snapshot (`seq > lastBallSeq`) is replayed.
  // 5. Skip redundant re-fetch on initial CONNECTED; DO refresh on subsequent real reconnects.
  useEffect(() => {
    let cancelled = false;
    hasSeenInitialConnectRef.current = false;
    prevConnectionStateRef.current = 'CONNECTING';

    const client = new MatchWebSocketClient({
      matchId: DEMO_MATCH_ID,
      onBall: (ball: BallEvent) => {
        if (cancelled) {
          return;
        }

        // Suppress stale or duplicate deliveries before touching scoreboard state.
        if (ball.seq <= highestSnapshotSeqRef.current) {
          return;
        }

        setRecentBalls((prev) => mergeAndSortBalls(prev, [ball]));

        const cycleChanged =
          lastCycleRef.current !== null && ball.cycleId !== lastCycleRef.current;

        if (ball.scoreboard && ball.scoreboard.id === ball.matchId) {
          clearFallbackRefreshTimer();
          highestSnapshotSeqRef.current = ball.seq;
          lastCycleRef.current = ball.scoreboard.cycleId;
          setMatch(ball.scoreboard);
        } else {
          // Replayed/legacy ball without embedded snapshot -> one coalesced refresh, never 1/ball.
          highestSnapshotSeqRef.current = ball.seq;
          scheduleCoalescedFallbackRefresh();
        }

        if (
          cycleChanged ||
          ball.legalBallNumber === 1 ||
          ball.legalBallNumber === 6 ||
          ball.isWicket
        ) {
          bumpRefresh();
        }
      },
      onLeaderboard: () => {
        bumpRefresh();
      },
      onChat: (message) => {
        setIncomingChatMessage(message);
      },
      onCommentary: (commentary) => {
        // Commentary never modifies ball sequence tracking.
        setIncomingCommentary({
          ballId: commentary.ballId,
          ballSeq: commentary.ballSeq,
          text: commentary.text,
          status: commentary.status
        });
      },
      onStatusChange: (status) => {
        if (cancelled) {
          return;
        }
        const prevState = prevConnectionStateRef.current;
        prevConnectionStateRef.current = status.state;
        setConnectionState(status.state);
        setLastBallSeq(status.lastSeq);

        // Only treat a transition INTO CONNECTED as a (re)connect — never trigger refreshes
        // when MatchWebSocketClient emits a lastSeq update while already CONNECTED.
        const enteredConnected =
          prevState !== 'CONNECTED' && status.state === 'CONNECTED';
        if (enteredConnected) {
          if (!hasSeenInitialConnectRef.current) {
            // Initial mount already fetched scoreboard, bounded tail, predictions, leaderboard, chat, commentary.
            hasSeenInitialConnectRef.current = true;
            return;
          }

          // Subsequent REAL reconnect: refresh authoritative state (WS replays missed balls via since).
          void loadScoreboardSnapshot({ includeTail: false });
          bumpRefresh();
          setChatRefreshSignal((prev) => prev + 1);
          setCommentaryRefreshSignal((prev) => prev + 1);
        }
      }
    });

    wsClientRef.current = client;

    void (async () => {
      const watermarkSeq = await loadScoreboardSnapshot({
        includeTail: true,
        isInitialBootstrap: true
      });
      if (cancelled) {
        return;
      }
      if (watermarkSeq !== null) {
        client.advanceLastSeq(watermarkSeq);
      }
      client.connect();
    })();

    return () => {
      cancelled = true;
      clearFallbackRefreshTimer();
      wsClientRef.current = null;
      client.disconnect();
    };
  }, [bumpRefresh, clearFallbackRefreshTimer, loadScoreboardSnapshot, scheduleCoalescedFallbackRefresh]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <Header user={user} connectionState={connectionState} onLogout={logout} />

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-8 px-4 py-6 sm:px-6 sm:py-8">
        {/* Primary Live Scoreboard */}
        <LiveScoreboard
          match={match}
          recentBalls={recentBalls}
          loading={matchLoading}
          error={matchError}
          connectionState={connectionState}
          lastBallSeq={lastBallSeq}
          onRetry={handleManualScoreRetry}
        />

        {/* Commentary & Ask the Match */}
        <div
          id="commentary"
          className="grid scroll-mt-24 gap-6 lg:grid-cols-12"
        >
          <div className="lg:col-span-7">
            <CommentaryFeed
              matchId={DEMO_MATCH_ID}
              balls={recentBalls}
              incomingCommentary={incomingCommentary}
              refreshSignal={commentaryRefreshSignal}
            />
          </div>
          <div className="lg:col-span-5">
            <AskMatchPanel matchId={DEMO_MATCH_ID} />
          </div>
        </div>

        {/* Fan Engagement: Predictions & Leaderboard */}
        <div
          id="predictions"
          className="grid scroll-mt-24 gap-6 md:grid-cols-2"
        >
          <PredictionPanel
            matchId={DEMO_MATCH_ID}
            user={user}
            token={session?.token ?? null}
            refreshSignal={refreshSignal}
            onPredictionSubmitted={bumpRefresh}
            onAuthExpired={handleAuthExpired}
          />
          <Leaderboard
            matchId={DEMO_MATCH_ID}
            currentUserId={user?.id ?? null}
            refreshSignal={refreshSignal}
          />
        </div>

        {/* Realtime Fan Chat */}
        <div id="chat" className="scroll-mt-24">
          <ChatPanel
            matchId={DEMO_MATCH_ID}
            user={user}
            token={session?.token ?? null}
            connectionState={connectionState}
            incomingMessage={incomingChatMessage}
            refreshSignal={chatRefreshSignal}
            onAuthExpired={handleAuthExpired}
          />
        </div>

        {/* Account & Match Centre Overview */}
        <section
          id="account"
          aria-labelledby="account-section-heading"
          className="scroll-mt-24 grid gap-6 border-t border-slate-800/80 pt-8 lg:grid-cols-12 lg:items-start"
        >
          <div className="space-y-4 lg:col-span-5">
            <p className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              Live Match Centre
            </p>
            <h2
              id="account-section-heading"
              className="text-2xl font-bold tracking-tight text-white sm:text-3xl"
            >
              Every delivery, live and verified.
            </h2>
            <p className="text-sm leading-relaxed text-slate-300 sm:text-base">
              Krikbuzz Live pairs a persistent PostgreSQL ball log with real-time WebSocket replay,
              atomic over predictions, moderated fan chat, and Gemini-powered commentary and Q&amp;A.
            </p>
            {sessionNotice && (
              <div
                role="alert"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
              >
                {sessionNotice}
              </div>
            )}
          </div>

          <div className="lg:col-span-7">
            {user ? (
              <UserSessionPanel user={user} onLogout={logout} />
            ) : (
              <AuthCard
                loading={loading}
                error={error}
                onClearError={clearError}
                onLogin={login}
                onSignup={signup}
              />
            )}
          </div>
        </section>
      </main>

      <footer className="mt-8 border-t border-slate-800/80 bg-slate-950/80 py-6 text-center text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-4 sm:flex-row sm:px-6">
          <p className="font-medium text-slate-400">Krikbuzz Live · Real-Time Cricket Match Centre</p>
          <p>Backed by PostgreSQL, Prisma, Express, native WebSockets &amp; Google Gemini</p>
        </div>
      </footer>
    </div>
  );
}
