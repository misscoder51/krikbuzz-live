export type ConnectionState =
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'ERROR';

import type { ChatMessageItem } from '../types/chat';
import type { CommentaryEntry } from '../types/commentary';
import type { MatchListItem } from '../types/match';

export interface BallEvent {
  type: 'ball';
  seq: number;
  id: string;
  matchId: string;
  cycleId: number;
  innings: number;
  overNumber: number;
  deliveryNumber: number;
  legalBallNumber: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: 'WIDE' | 'NO_BALL' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | null;
  dismissedBatter: string | null;
  createdAt: string;
  scoreboard?: MatchListItem;
}

export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  cycleId: number;
}

export interface ChatEvent {
  type: 'chat';
  message: ChatMessageItem;
}

export interface CommentaryWsEvent extends CommentaryEntry {
  type: 'commentary';
  matchId: string;
}

export interface MatchWebSocketStatus {
  state: ConnectionState;
  matchId: string;
  lastSeq: number;
  lastSyncedAt: string | null;
  reconnectAttempts: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface MatchWebSocketOptions {
  matchId: string;
  onBall: (ball: BallEvent) => void;
  onLeaderboard?: (event: LeaderboardEvent) => void;
  onChat?: (message: ChatMessageItem) => void;
  onCommentary?: (commentary: CommentaryWsEvent) => void;
  onStatusChange?: (status: MatchWebSocketStatus) => void;
  storage?: StorageLike;
  createSocket?: (url: string) => WebSocketLike;
  location?: { protocol: string; host: string };
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
}

const STORAGE_PREFIX = 'krikbuzz_last_seq:';
const DEFAULT_INITIAL_BACKOFF_MS = 500;
const DEFAULT_MAX_BACKOFF_MS = 30_000;

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function getStoredLastSeq(matchId: string, storage?: StorageLike): number {
  const store = storage ?? getDefaultStorage();
  if (!store) {
    return 0;
  }

  try {
    const raw = store.getItem(`${STORAGE_PREFIX}${matchId}`);
    if (!raw || !/^\d+$/.test(raw.trim())) {
      return 0;
    }
    const parsed = Number(raw.trim());
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function setStoredLastSeq(
  matchId: string,
  seq: number,
  storage?: StorageLike
): void {
  if (!Number.isSafeInteger(seq) || seq < 0) {
    return;
  }

  const store = storage ?? getDefaultStorage();
  if (!store) {
    return;
  }

  try {
    store.setItem(`${STORAGE_PREFIX}${matchId}`, String(seq));
  } catch {
    // Ignore storage quota/privacy failures.
  }
}

/**
 * Builds the exact `/ws?matchId=<id>&since=<seq>` URL, using `wss://` automatically on HTTPS.
 */
export function buildWebSocketUrl(
  matchId: string,
  since: number,
  locationOverride?: { protocol: string; host: string }
): string {
  const loc =
    locationOverride ??
    (typeof window !== 'undefined'
      ? { protocol: window.location.protocol, host: window.location.host }
      : { protocol: 'http:', host: 'localhost:4000' });

  const wsProtocol = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  const encodedMatchId = encodeURIComponent(matchId);
  const safeSince = Number.isSafeInteger(since) && since >= 0 ? since : 0;
  return `${wsProtocol}//${loc.host}/ws?matchId=${encodedMatchId}&since=${safeSince}`;
}

/**
 * Exponential backoff with jitter (500ms initial, 30s max) to avoid synchronized reconnect storms.
 */
export function computeReconnectDelay(
  attempt: number,
  initialBackoffMs: number = DEFAULT_INITIAL_BACKOFF_MS,
  maxBackoffMs: number = DEFAULT_MAX_BACKOFF_MS,
  random: () => number = Math.random
): number {
  const safeAttempt = Math.max(0, attempt);
  const exponential = Math.min(maxBackoffMs, initialBackoffMs * Math.pow(2, safeAttempt));
  const jitterFactor = 0.5 + 0.5 * Math.min(1, Math.max(0, random()));
  return Math.round(exponential * jitterFactor);
}

/**
 * Parses and validates an incoming WebSocket message as a `ball` event.
 */
export function parseAndValidateBallEvent(
  rawData: unknown,
  expectedMatchId?: string
): BallEvent | null {
  if (typeof rawData !== 'string') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.type !== 'ball') {
    return null;
  }

  if (
    typeof candidate.seq !== 'number' ||
    !Number.isSafeInteger(candidate.seq) ||
    candidate.seq < 1
  ) {
    return null;
  }

  if (typeof candidate.matchId !== 'string' || candidate.matchId.length === 0) {
    return null;
  }

  if (expectedMatchId && candidate.matchId !== expectedMatchId) {
    return null;
  }

  return parsed as BallEvent;
}

export function parseAndValidateLeaderboardEvent(
  rawData: unknown,
  expectedMatchId?: string
): LeaderboardEvent | null {
  if (typeof rawData !== 'string') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.type !== 'leaderboard') {
    return null;
  }

  if (typeof candidate.matchId !== 'string' || candidate.matchId.length === 0) {
    return null;
  }

  if (expectedMatchId && candidate.matchId !== expectedMatchId) {
    return null;
  }

  if (
    typeof candidate.cycleId !== 'number' ||
    !Number.isSafeInteger(candidate.cycleId) ||
    candidate.cycleId < 1
  ) {
    return null;
  }

  return parsed as LeaderboardEvent;
}

export function parseAndValidateChatEvent(
  rawData: unknown,
  expectedMatchId?: string
): ChatEvent | null {
  if (typeof rawData !== 'string') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.type !== 'chat') {
    return null;
  }

  const msg = candidate.message as Record<string, unknown> | undefined;
  if (
    !msg ||
    typeof msg.id !== 'string' ||
    typeof msg.matchId !== 'string' ||
    typeof msg.text !== 'string' ||
    typeof msg.createdAt !== 'string'
  ) {
    return null;
  }

  const user = msg.user as Record<string, unknown> | undefined;
  if (!user || typeof user.id !== 'string' || typeof user.name !== 'string') {
    return null;
  }

  if (expectedMatchId && msg.matchId !== expectedMatchId) {
    return null;
  }

  return parsed as ChatEvent;
}

export function parseAndValidateCommentaryEvent(
  rawData: unknown,
  expectedMatchId?: string
): CommentaryWsEvent | null {
  if (typeof rawData !== 'string') {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;
  if (candidate.type !== 'commentary') {
    return null;
  }

  if (
    typeof candidate.matchId !== 'string' ||
    typeof candidate.ballId !== 'string' ||
    typeof candidate.ballSeq !== 'number' ||
    !Number.isSafeInteger(candidate.ballSeq) ||
    typeof candidate.text !== 'string' ||
    (candidate.status !== 'GENERATED' && candidate.status !== 'FALLBACK')
  ) {
    return null;
  }

  if (expectedMatchId && candidate.matchId !== expectedMatchId) {
    return null;
  }

  return parsed as CommentaryWsEvent;
}

/**
 * Reusable frontend WebSocket client for Krikbuzz Live with:
 * - Persisted per-match `lastSeq` checkpoints
 * - Exact-once duplicate and out-of-order suppression
 * - Exponential backoff with jitter on unexpected disconnects
 * - Clean intentional shutdown without reconnecting
 */
export class MatchWebSocketClient {
  private readonly matchId: string;
  private readonly onBall: (ball: BallEvent) => void;
  private readonly onLeaderboard?: (event: LeaderboardEvent) => void;
  private readonly onChat?: (message: ChatMessageItem) => void;
  private readonly onCommentary?: (commentary: CommentaryWsEvent) => void;
  private readonly onStatusChange?: (status: MatchWebSocketStatus) => void;
  private readonly storage?: StorageLike;
  private readonly createSocket: (url: string) => WebSocketLike;
  private readonly location?: { protocol: string; host: string };
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly random: () => number;

  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  private state: ConnectionState = 'DISCONNECTED';
  private lastSeq: number;
  private lastSyncedAt: string | null = null;
  private reconnectAttempts = 0;

  constructor(options: MatchWebSocketOptions) {
    this.matchId = options.matchId;
    this.onBall = options.onBall;
    this.onLeaderboard = options.onLeaderboard;
    this.onChat = options.onChat;
    this.onCommentary = options.onCommentary;
    this.onStatusChange = options.onStatusChange;
    this.storage = options.storage;
    this.createSocket =
      options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    this.location = options.location;
    this.initialBackoffMs = options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.random = options.random ?? Math.random;
    this.lastSeq = getStoredLastSeq(this.matchId, this.storage);
  }

  public getStatus(): MatchWebSocketStatus {
    return {
      state: this.state,
      matchId: this.matchId,
      lastSeq: this.lastSeq,
      lastSyncedAt: this.lastSyncedAt,
      reconnectAttempts: this.reconnectAttempts
    };
  }

  /**
   * Moves the checkpoint forward after an authoritative HTTP tail load so the initial
   * WebSocket handshake avoids replaying obsolete history. Never moves backward.
   */
  public advanceLastSeq(seq: number): void {
    if (!Number.isSafeInteger(seq) || seq <= this.lastSeq) {
      return;
    }
    this.lastSeq = seq;
    this.lastSyncedAt = new Date().toISOString();
    setStoredLastSeq(this.matchId, this.lastSeq, this.storage);
    this.emitStatus();
  }

  public connect(): void {
    this.intentionalClose = false;
    this.clearReconnectTimer();

    if (this.socket) {
      return;
    }

    const nextState: ConnectionState =
      this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING';
    this.setState(nextState);

    const url = buildWebSocketUrl(this.matchId, this.lastSeq, this.location);
    const socket = this.createSocket(url);
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket || this.intentionalClose) {
        return;
      }
      this.reconnectAttempts = 0;
      this.lastSyncedAt = new Date().toISOString();
      this.setState('CONNECTED');
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket || this.intentionalClose) {
        return;
      }

      const leaderboard = parseAndValidateLeaderboardEvent(event.data, this.matchId);
      if (leaderboard) {
        this.onLeaderboard?.(leaderboard);
        return;
      }

      const chat = parseAndValidateChatEvent(event.data, this.matchId);
      if (chat) {
        this.onChat?.(chat.message);
        return;
      }

      const commentary = parseAndValidateCommentaryEvent(event.data, this.matchId);
      if (commentary) {
        this.onCommentary?.(commentary);
        return;
      }

      const ball = parseAndValidateBallEvent(event.data, this.matchId);
      if (!ball) {
        return;
      }

      // Suppress duplicates and older/out-of-order deliveries without assuming contiguous seq.
      if (ball.seq <= this.lastSeq) {
        return;
      }

      // Apply callback FIRST; update & persist lastSeq ONLY after successful processing.
      this.onBall(ball);
      this.lastSeq = ball.seq;
      this.lastSyncedAt = new Date().toISOString();
      setStoredLastSeq(this.matchId, this.lastSeq, this.storage);
      this.emitStatus();
    };

    socket.onerror = () => {
      if (this.socket !== socket || this.intentionalClose) {
        return;
      }
      this.setState('ERROR');
    };

    socket.onclose = () => {
      if (this.socket === socket) {
        this.socket = null;
      }

      if (this.intentionalClose) {
        this.setState('DISCONNECTED');
        return;
      }

      this.scheduleReconnect();
    };
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;

    const current = this.socket;
    this.socket = null;
    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      try {
        current.close(1000, 'Client disconnected');
      } catch {
        // ignore close failures
      }
    }

    this.setState('DISCONNECTED');
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose || this.reconnectTimer !== null) {
      return;
    }

    const delayMs = computeReconnectDelay(
      this.reconnectAttempts,
      this.initialBackoffMs,
      this.maxBackoffMs,
      this.random
    );
    this.reconnectAttempts += 1;
    this.setState('RECONNECTING');

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose) {
        this.connect();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setState(nextState: ConnectionState): void {
    this.state = nextState;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }
}
