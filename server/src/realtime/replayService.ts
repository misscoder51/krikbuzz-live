import WebSocket from 'ws';
import { getPrisma } from '../config/prisma';
import type { StoredBallRecord } from '../cricket/types';
import type { BallBroadcaster } from './ballBroadcaster';
import type { ConnectionManager } from './connectionManager';
import { toBallEvent, type ManagedConnection } from './types';

export const DEFAULT_REPLAY_BATCH_SIZE = 500;

export type ReplayBatchFetcher = (
  matchId: string,
  afterSeq: number,
  batchSize: number
) => Promise<StoredBallRecord[]>;

export interface ReplayOptions {
  batchSize?: number;
  fetchBatch?: ReplayBatchFetcher;
}

export async function fetchBallsBatchFromDb(
  matchId: string,
  afterSeq: number,
  batchSize: number
): Promise<StoredBallRecord[]> {
  const prisma = getPrisma();
  const rows = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: afterSeq }
    },
    orderBy: { seq: 'asc' },
    take: batchSize
  });

  return rows.map((row) => ({
    ...row
  }));
}

/**
 * Race-free database-backed reconnect replay.
 *
 * Precondition: `conn` is ALREADY registered in ConnectionManager with mode === 'REPLAYING'
 * so every live committed ball broadcast during async DB fetches is captured in `conn.buffer`.
 *
 * Algorithm:
 * 1. Fetch historical balls with `seq > cursor` in bounded ascending batches.
 * 2. Send each historical ball strictly in order, advancing `cursor` and `conn.lastSentSeq`.
 * 3. Synchronously (with NO await inside the critical section):
 *    - Drain & sort `conn.buffer` by `seq ASC`.
 *    - Skip any buffered event with `seq <= conn.lastSentSeq` (exact-once dedup).
 *    - Send remaining buffered events in strictly ascending order.
 *    - Atomically switch `conn.mode = 'LIVE'`.
 *
 * Because Node.js runs synchronous code without interleaving between awaits, no live event
 * can slip between draining the buffer and entering LIVE mode.
 */
export async function replayMissedBalls(
  conn: ManagedConnection,
  connections: ConnectionManager,
  broadcaster: BallBroadcaster,
  options: ReplayOptions = {}
): Promise<void> {
  const batchSize = options.batchSize ?? DEFAULT_REPLAY_BATCH_SIZE;
  const fetchBatch = options.fetchBatch ?? fetchBallsBatchFromDb;

  let cursor = conn.since;

  try {
    while (!conn.closed && conn.socket.readyState === WebSocket.OPEN) {
      const batch = await fetchBatch(conn.matchId, cursor, batchSize);

      if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
        return;
      }

      if (batch.length === 0) {
        break;
      }

      for (const ball of batch) {
        if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
          return;
        }
        const event = toBallEvent(ball);
        broadcaster.sendBallToConnection(conn, event);
        cursor = event.seq;
      }

      if (batch.length < batchSize) {
        break;
      }
    }

    if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
      return;
    }

    // Critical section: NO await between draining buffer, dedup-sending, and flipping to LIVE.
    const buffered = conn.buffer;
    conn.buffer = [];
    buffered.sort((a, b) => a.seq - b.seq);

    for (const event of buffered) {
      if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (event.seq <= conn.lastSentSeq) {
        continue;
      }
      broadcaster.sendBallToConnection(conn, event);
    }

    if (!conn.closed) {
      conn.mode = 'LIVE';
      if (conn.pendingLeaderboardCycleId !== null) {
        const cycleId = conn.pendingLeaderboardCycleId;
        conn.pendingLeaderboardCycleId = null;
        broadcaster.publishLeaderboard(conn.matchId, cycleId);
      }
    }
  } catch (error) {
    console.error(
      `[ws] Replay failed for connection ${conn.id} (match=${conn.matchId}):`,
      error instanceof Error ? error.message : error
    );
    connections.unregister(conn);
    try {
      conn.socket.close(1011, 'Replay failed; please reconnect');
    } catch {
      conn.socket.terminate();
    }
  }
}
