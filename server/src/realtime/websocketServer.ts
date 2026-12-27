import type http from 'http';
import type { Duplex } from 'stream';
import WebSocket, { WebSocketServer } from 'ws';
import { getPrisma } from '../config/prisma';
import type { MatchScoreboardSnapshot, StoredBallRecord } from '../cricket/types';
import { BallBroadcaster } from './ballBroadcaster';
import { ConnectionManager } from './connectionManager';
import { replayMissedBalls, type ReplayOptions } from './replayService';
import {
  validateWsUpgradeRequest,
  type ChatBroadcastPayload,
  type CommentaryEvent
} from './types';

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;

export interface WebSocketHubOptions {
  heartbeatIntervalMs?: number;
  bufferedBytesThreshold?: number;
  replayOptions?: ReplayOptions;
  matchExists?: (matchId: string) => Promise<boolean>;
}

export interface WebSocketHub {
  broadcastBall: (ball: StoredBallRecord, scoreboard?: MatchScoreboardSnapshot) => number;
  broadcastLeaderboard: (matchId: string, cycleId: number) => number;
  broadcastChat: (message: ChatBroadcastPayload) => number;
  broadcastCommentary: (event: Omit<CommentaryEvent, 'type'>) => number;
  getConnectionCount: (matchId?: string) => number;
  close: () => Promise<void>;
}

async function defaultMatchExists(matchId: string): Promise<boolean> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true }
  });
  return match !== null;
}

function rejectUpgrade(socket: Duplex, statusCode: number, message: string): void {
  const reason = statusCode === 404 ? 'Not Found' : statusCode === 400 ? 'Bad Request' : 'Internal Server Error';
  const body = JSON.stringify({ error: { message } });
  const response =
    `HTTP/1.1 ${statusCode} ${reason}\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: ${Buffer.byteLength(body)}\r\n` +
    `Connection: close\r\n` +
    `\r\n` +
    body;

  try {
    socket.write(response);
  } catch {
    // ignore write failures on closed sockets
  }
  socket.destroy();
}

/**
 * Attaches a native `ws` WebSocket server to an existing HTTP server at `/ws`.
 * Accepts connections matching: ws://<host>:<port>/ws?matchId=<id>&since=<seq>
 */
export function attachWebSocketServer(
  httpServer: http.Server,
  options: WebSocketHubOptions = {}
): WebSocketHub {
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const matchExists = options.matchExists ?? defaultMatchExists;

  const connections = new ConnectionManager();
  const broadcaster = new BallBroadcaster(connections, options.bufferedBytesThreshold);
  const wss = new WebSocketServer({ noServer: true });

  // Single shared heartbeat interval detects dead clients and cleans them up safely.
  const heartbeatTimer = setInterval(() => {
    for (const conn of Array.from(connections.getAllConnections())) {
      if (conn.closed || conn.socket.readyState !== WebSocket.OPEN) {
        connections.unregister(conn);
        continue;
      }

      if (!conn.isAlive) {
        connections.unregister(conn);
        try {
          conn.socket.terminate();
        } catch {
          // ignore
        }
        continue;
      }

      conn.isAlive = false;
      try {
        conn.socket.ping();
      } catch {
        connections.unregister(conn);
        try {
          conn.socket.terminate();
        } catch {
          // ignore
        }
      }
    }
  }, heartbeatIntervalMs);

  if (process.env.NODE_ENV === 'test') {
    heartbeatTimer.unref();
  }

  const onUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer): void => {
    const validation = validateWsUpgradeRequest(req.url);
    if (!validation.ok) {
      rejectUpgrade(socket, validation.statusCode, validation.message);
      return;
    }

    const { matchId, since } = validation.params;

    void (async () => {
      try {
        const exists = await matchExists(matchId);
        if (!exists) {
          rejectUpgrade(socket, 404, `Match "${matchId}" was not found`);
          return;
        }
      } catch (error) {
        console.error(
          `[ws] Error validating match "${matchId}" during upgrade:`,
          error instanceof Error ? error.message : error
        );
        rejectUpgrade(socket, 500, 'Unable to validate match');
        return;
      }

      if (socket.destroyed) {
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        // Step 1: Register synchronously in REPLAYING mode BEFORE starting async DB replay.
        const conn = connections.register(matchId, ws, since);

        ws.on('pong', () => {
          conn.isAlive = true;
        });

        ws.on('close', () => {
          connections.unregister(conn);
        });

        ws.on('error', () => {
          connections.unregister(conn);
        });

        // Step 2: Run race-free batched DB replay + deduplicated buffer flush -> LIVE.
        void replayMissedBalls(conn, connections, broadcaster, options.replayOptions);
      });
    })();
  };

  httpServer.on('upgrade', onUpgrade);

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer);
    httpServer.off('upgrade', onUpgrade);

    for (const conn of Array.from(connections.getAllConnections())) {
      connections.unregister(conn);
      try {
        conn.socket.close(1001, 'Server shutting down');
      } catch {
        try {
          conn.socket.terminate();
        } catch {
          // ignore
        }
      }
    }

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
  };

  return {
    broadcastBall: (ball, scoreboard) => broadcaster.publishBall(ball, scoreboard),
    broadcastLeaderboard: (matchId, cycleId) => broadcaster.publishLeaderboard(matchId, cycleId),
    broadcastChat: (message) => broadcaster.publishChat(message),
    broadcastCommentary: (event) => broadcaster.publishCommentary(event),
    getConnectionCount: (matchId) => connections.getConnectionCount(matchId),
    close
  };
}
