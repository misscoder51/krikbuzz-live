import WebSocket from 'ws';
import type { MatchScoreboardSnapshot, StoredBallRecord } from '../cricket/types';
import type { ConnectionManager } from './connectionManager';
import {
  toBallEvent,
  type BallEvent,
  type ChatBroadcastPayload,
  type ChatEvent,
  type CommentaryEvent,
  type LeaderboardEvent,
  type ManagedConnection
} from './types';

// Disconnect consumers that fall >1 MB behind so they recover cleanly via ?since=<lastSeq> replay
// rather than silently dropping ball events or starving memory.
export const SLOW_CONSUMER_BUFFERED_BYTES_THRESHOLD = 1024 * 1024;
export const WS_CLOSE_SLOW_CONSUMER = 1013;

export class BallBroadcaster {
  private readonly connections: ConnectionManager;
  private readonly bufferedBytesThreshold: number;

  constructor(
    connections: ConnectionManager,
    bufferedBytesThreshold: number = SLOW_CONSUMER_BUFFERED_BYTES_THRESHOLD
  ) {
    this.connections = connections;
    this.bufferedBytesThreshold = bufferedBytesThreshold;
  }

  /**
   * Sends a single BallEvent to a connection if open, within backpressure limit,
   * and strictly newer than `conn.lastSentSeq`.
   * Returns true if handed off to ws.send(), false if skipped or disconnected.
   */
  public sendBallToConnection(
    conn: ManagedConnection,
    event: BallEvent,
    preSerialized?: string
  ): boolean {
    if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
      return false;
    }

    if (conn.socket.bufferedAmount > this.bufferedBytesThreshold) {
      console.warn(
        `[ws] Disconnecting slow consumer ${conn.id} (match=${conn.matchId}, bufferedAmount=${conn.socket.bufferedAmount})`
      );
      this.connections.unregister(conn);
      try {
        conn.socket.close(WS_CLOSE_SLOW_CONSUMER, 'Slow consumer; reconnect with since cursor');
      } catch {
        conn.socket.terminate();
      }
      return false;
    }

    if (event.seq <= conn.lastSentSeq) {
      return false;
    }

    const payload = preSerialized ?? JSON.stringify(event);
    conn.lastSentSeq = event.seq;

    try {
      conn.socket.send(payload, (error) => {
        if (error) {
          this.connections.unregister(conn);
          try {
            conn.socket.terminate();
          } catch {
            // ignore close/terminate failures on broken sockets
          }
        }
      });
      return true;
    } catch {
      this.connections.unregister(conn);
      try {
        conn.socket.terminate();
      } catch {
        // ignore
      }
      return false;
    }
  }

  /**
   * Broadcasts a committed persisted Ball to all connections subscribed to its match.
   * - REPLAYING connections buffer the event for ordered, deduplicated flush after DB replay.
   * - LIVE connections receive the pre-serialized JSON immediately in non-blocking fan-out.
   */
  public publishBall(
    ball: StoredBallRecord,
    scoreboard?: MatchScoreboardSnapshot
  ): number {
    const subscribers = this.connections.getSubscribers(ball.matchId);
    if (subscribers.size === 0) {
      return 0;
    }

    const event = toBallEvent(ball, scoreboard);
    // Serialize once per persisted ball for efficient fan-out across 50+ subscribers.
    const serialized = JSON.stringify(event);
    let sentCount = 0;

    for (const conn of Array.from(subscribers)) {
      if (conn.closed) {
        continue;
      }

      if (conn.mode === 'REPLAYING') {
        conn.buffer.push(event);
        continue;
      }

      if (this.sendBallToConnection(conn, event, serialized)) {
        sentCount += 1;
      }
    }

    return sentCount;
  }

  /**
   * Broadcasts a lightweight leaderboard invalidation signal to LIVE subscribers of a match.
   * Never alters ball sequences, replay buffers, or `lastSentSeq`.
   */
  public publishLeaderboard(matchId: string, cycleId: number): number {
    const subscribers = this.connections.getSubscribers(matchId);
    if (subscribers.size === 0) {
      return 0;
    }

    const event: LeaderboardEvent = {
      type: 'leaderboard',
      matchId,
      cycleId
    };
    const serialized = JSON.stringify(event);
    let sentCount = 0;

    for (const conn of Array.from(subscribers)) {
      if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      // Defer leaderboard signal while replaying so it is delivered right after entering LIVE mode.
      if (conn.mode === 'REPLAYING') {
        conn.pendingLeaderboardCycleId = cycleId;
        continue;
      }

      if (conn.socket.bufferedAmount > this.bufferedBytesThreshold) {
        continue;
      }

      try {
        conn.socket.send(serialized, (error) => {
          if (error) {
            this.connections.unregister(conn);
          }
        });
        sentCount += 1;
      } catch {
        this.connections.unregister(conn);
      }
    }

    return sentCount;
  }

  /**
   * Broadcasts an already-persisted, approved chat message strictly to subscribers of its match.
   * Does not touch ball replay buffers, ball sequence numbers, or `lastSentSeq`.
   */
  public publishChat(message: ChatBroadcastPayload): number {
    const subscribers = this.connections.getSubscribers(message.matchId);
    if (subscribers.size === 0) {
      return 0;
    }

    const event: ChatEvent = {
      type: 'chat',
      message
    };
    const serialized = JSON.stringify(event);
    let sentCount = 0;

    for (const conn of Array.from(subscribers)) {
      if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (conn.socket.bufferedAmount > this.bufferedBytesThreshold) {
        continue;
      }

      try {
        conn.socket.send(serialized, (error) => {
          if (error) {
            this.connections.unregister(conn);
          }
        });
        sentCount += 1;
      } catch {
        this.connections.unregister(conn);
      }
    }

    return sentCount;
  }

  /**
   * Broadcasts finalized, persisted commentary strictly to LIVE subscribers of its match.
   * Never modifies ball `seq`, `lastSentSeq`, or replay buffers.
   */
  public publishCommentary(event: Omit<CommentaryEvent, 'type'>): number {
    const subscribers = this.connections.getSubscribers(event.matchId);
    if (subscribers.size === 0) {
      return 0;
    }

    const payload: CommentaryEvent = {
      type: 'commentary',
      ...event
    };
    const serialized = JSON.stringify(payload);
    let sentCount = 0;

    for (const conn of Array.from(subscribers)) {
      if (conn.closed || conn.mode !== 'LIVE' || conn.socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (conn.socket.bufferedAmount > this.bufferedBytesThreshold) {
        continue;
      }

      try {
        conn.socket.send(serialized, (error) => {
          if (error) {
            this.connections.unregister(conn);
          }
        });
        sentCount += 1;
      } catch {
        this.connections.unregister(conn);
      }
    }

    return sentCount;
  }
}
