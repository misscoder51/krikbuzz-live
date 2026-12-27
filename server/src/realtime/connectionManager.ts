import crypto from 'crypto';
import type WebSocket from 'ws';
import type { ManagedConnection } from './types';

/**
 * Match-indexed registry for active WebSocket connections.
 * No per-IP connection limits are imposed.
 */
export class ConnectionManager {
  private readonly byMatch = new Map<string, Set<ManagedConnection>>();
  private readonly all = new Set<ManagedConnection>();

  /**
   * Registers a socket immediately in REPLAYING mode with an empty buffer so
   * live events arriving during asynchronous replay are captured without races.
   */
  public register(matchId: string, socket: WebSocket, since: number): ManagedConnection {
    const connection: ManagedConnection = {
      id: crypto.randomUUID(),
      socket,
      matchId,
      since,
      mode: 'REPLAYING',
      lastSentSeq: since,
      buffer: [],
      pendingLeaderboardCycleId: null,
      isAlive: true,
      closed: false
    };

    let subscribers = this.byMatch.get(matchId);
    if (!subscribers) {
      subscribers = new Set<ManagedConnection>();
      this.byMatch.set(matchId, subscribers);
    }

    subscribers.add(connection);
    this.all.add(connection);

    return connection;
  }

  public unregister(connection: ManagedConnection): void {
    if (connection.closed && !this.all.has(connection)) {
      return;
    }

    connection.closed = true;
    connection.buffer = [];
    this.all.delete(connection);

    const subscribers = this.byMatch.get(connection.matchId);
    if (subscribers) {
      subscribers.delete(connection);
      if (subscribers.size === 0) {
        this.byMatch.delete(connection.matchId);
      }
    }
  }

  public getSubscribers(matchId: string): ReadonlySet<ManagedConnection> {
    return this.byMatch.get(matchId) ?? emptySet;
  }

  public getAllConnections(): ReadonlySet<ManagedConnection> {
    return this.all;
  }

  public getConnectionCount(matchId?: string): number {
    if (matchId !== undefined) {
      return this.byMatch.get(matchId)?.size ?? 0;
    }
    return this.all.size;
  }
}

const emptySet: ReadonlySet<ManagedConnection> = new Set();
