import http from 'http';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoredBallRecord } from '../src/cricket/types';
import { BallBroadcaster } from '../src/realtime/ballBroadcaster';
import { ConnectionManager } from '../src/realtime/connectionManager';
import { replayMissedBalls } from '../src/realtime/replayService';
import { validateWsUpgradeRequest, type BallEvent } from '../src/realtime/types';
import { attachWebSocketServer, type WebSocketHub } from '../src/realtime/websocketServer';

function makeBall(seq: number, matchId = 'demo'): StoredBallRecord {
  return {
    id: `ball-${matchId}-${seq}`,
    seq,
    matchId,
    cycleId: 1,
    innings: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    deliveryNumber: ((seq - 1) % 6) + 1,
    legalBallNumber: ((seq - 1) % 6) + 1,
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    bowler: 'Nitin Bose',
    batterRuns: seq % 2 === 0 ? 4 : 1,
    extraRuns: 0,
    totalRuns: seq % 2 === 0 ? 4 : 1,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    createdAt: new Date('2026-12-24T00:00:00Z')
  };
}

function createFakeSocket(overrides?: { bufferedAmount?: number }) {
  const sent: string[] = [];
  const closeCalls: Array<{ code?: number; reason?: string }> = [];
  let terminated = false;

  const socket = {
    readyState: WebSocket.OPEN,
    bufferedAmount: overrides?.bufferedAmount ?? 0,
    send: (data: string, cb?: (err?: Error) => void) => {
      sent.push(data);
      cb?.();
    },
    close: (code?: number, reason?: string) => {
      closeCalls.push({ code, reason });
      socket.readyState = WebSocket.CLOSED;
    },
    terminate: () => {
      terminated = true;
      socket.readyState = WebSocket.CLOSED;
    }
  };

  return {
    socket: socket as unknown as WebSocket,
    rawSocket: socket,
    sent,
    closeCalls,
    isTerminated: () => terminated
  };
}

async function startTestServer(options: Parameters<typeof attachWebSocketServer>[1]) {
  const server = http.createServer();
  const hub = attachWebSocketServer(server, options);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return { server, hub, port: address.port };
}

function connectClient(url: string): Promise<{ ws: WebSocket; messages: BallEvent[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: BallEvent[] = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as BallEvent);
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

function expectUpgradeRejection(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error(`Expected upgrade rejection for ${url}, but connection opened`));
    });
    ws.once('error', (err) => {
      // ignore socket hangup after unexpected-response
      if (!err.message.includes('Unexpected server response')) {
        reject(err);
      }
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('WebSocket validation, hub, fan-out, replay, and race safety', () => {
  const activeServers: Array<{ server: http.Server; hub: WebSocketHub }> = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const entry = activeServers.pop()!;
      await entry.hub.close();
      await new Promise<void>((resolve) => entry.server.close(() => resolve()));
    }
  });

  it('validates /ws path, matchId, and since query parameters strictly', () => {
    expect(validateWsUpgradeRequest('/ws?matchId=demo&since=0')).toEqual({
      ok: true,
      params: { matchId: 'demo', since: 0 }
    });
    expect(validateWsUpgradeRequest('/ws?matchId=demo')).toEqual({
      ok: true,
      params: { matchId: 'demo', since: 0 }
    });
    expect(validateWsUpgradeRequest('/wrong?matchId=demo&since=0').ok).toBe(false);
    expect(validateWsUpgradeRequest('/ws?since=0').ok).toBe(false);
    expect(validateWsUpgradeRequest('/ws?matchId=bad/id&since=0').ok).toBe(false);
    expect(validateWsUpgradeRequest('/ws?matchId=demo&since=-1').ok).toBe(false);
    expect(validateWsUpgradeRequest('/ws?matchId=demo&since=abc').ok).toBe(false);
    expect(validateWsUpgradeRequest('/ws?matchId=demo&since=1.5').ok).toBe(false);
  });

  it('rejects invalid paths, invalid parameters, and unknown matches on upgrade', async () => {
    const srv = await startTestServer({
      matchExists: async (id) => id === 'demo',
      replayOptions: { fetchBatch: async () => [] }
    });
    activeServers.push(srv);

    expect(await expectUpgradeRejection(`ws://127.0.0.1:${srv.port}/other?matchId=demo&since=0`)).toBe(404);
    expect(await expectUpgradeRejection(`ws://127.0.0.1:${srv.port}/ws?matchId=demo&since=-5`)).toBe(400);
    expect(await expectUpgradeRejection(`ws://127.0.0.1:${srv.port}/ws?matchId=missing&since=0`)).toBe(404);
  });

  it('isolates subscriptions by matchId and cleans up closed connections', async () => {
    const srv = await startTestServer({
      matchExists: async (id) => id === 'demo' || id === 'other',
      replayOptions: { fetchBatch: async () => [] }
    });
    activeServers.push(srv);

    const demoClient = await connectClient(`ws://127.0.0.1:${srv.port}/ws?matchId=demo&since=0`);
    const otherClient = await connectClient(`ws://127.0.0.1:${srv.port}/ws?matchId=other&since=0`);
    await wait(30);

    expect(srv.hub.getConnectionCount('demo')).toBe(1);
    expect(srv.hub.getConnectionCount('other')).toBe(1);

    srv.hub.broadcastBall(makeBall(10, 'demo'));
    srv.hub.broadcastBall(makeBall(11, 'other'));
    await wait(30);

    expect(demoClient.messages.map((m) => m.seq)).toEqual([10]);
    expect(otherClient.messages.map((m) => m.seq)).toEqual([11]);

    demoClient.ws.close();
    otherClient.ws.close();
    await wait(50);

    expect(srv.hub.getConnectionCount()).toBe(0);
  });

  it('replays large history across bounded batches with zero gaps and zero duplicates', async () => {
    const history = [1, 2, 3, 4, 5, 6, 7].map((seq) => makeBall(seq));
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const fake = createFakeSocket();
    const conn = connections.register('demo', fake.socket, 1);

    const batchCursors: number[] = [];
    await replayMissedBalls(conn, connections, broadcaster, {
      batchSize: 2,
      fetchBatch: async (_matchId, afterSeq, limit) => {
        batchCursors.push(afterSeq);
        return history.filter((b) => b.seq > afterSeq).slice(0, limit);
      }
    });

    const deliveredSeqs = fake.sent.map((raw) => (JSON.parse(raw) as BallEvent).seq);
    expect(deliveredSeqs).toEqual([2, 3, 4, 5, 6, 7]);
    expect(batchCursors).toEqual([1, 3, 5, 7]);
    expect(conn.mode).toBe('LIVE');
  });

  it('prevents races: buffers during initial fetch & between batches, deduplicates overlap, flushes in order', async () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const fake = createFakeSocket();
    const conn = connections.register('demo', fake.socket, 100);

    const dbBalls = [101, 102, 103, 104].map((seq) => makeBall(seq));
    let callCount = 0;

    await replayMissedBalls(conn, connections, broadcaster, {
      batchSize: 2,
      fetchBatch: async (_matchId, afterSeq, limit) => {
        callCount += 1;

        if (callCount === 1) {
          // Scenario 1 & 5: ball 103 arrives during initial DB fetch (overlaps with batch 2!)
          // and ball 105 arrives live (not yet in dbBalls snapshot).
          broadcaster.publishBall(makeBall(103));
          broadcaster.publishBall(makeBall(105));
          return dbBalls.filter((b) => b.seq > afterSeq).slice(0, limit);
        }

        if (callCount === 2) {
          // Scenario 2 & 4: multiple balls arrive out-of-order between batches + duplicate 104.
          broadcaster.publishBall(makeBall(107));
          broadcaster.publishBall(makeBall(104));
          broadcaster.publishBall(makeBall(106));
          return dbBalls.filter((b) => b.seq > afterSeq).slice(0, limit);
        }

        return [];
      }
    });

    // Scenario 3: now in LIVE mode — ball 108 arrives immediately after flush.
    broadcaster.publishBall(makeBall(108));

    const deliveredSeqs = fake.sent.map((raw) => (JSON.parse(raw) as BallEvent).seq);
    expect(deliveredSeqs).toEqual([101, 102, 103, 104, 105, 106, 107, 108]);
    expect(conn.mode).toBe('LIVE');
    expect(conn.lastSentSeq).toBe(108);
  });

  it('aborts replay cleanly when a socket closes mid-replay', async () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const fake = createFakeSocket();
    const conn = connections.register('demo', fake.socket, 0);

    await replayMissedBalls(conn, connections, broadcaster, {
      batchSize: 2,
      fetchBatch: async () => {
        // Simulate client disconnecting while awaiting PostgreSQL batch.
        connections.unregister(conn);
        return [makeBall(1), makeBall(2)];
      }
    });

    expect(fake.sent).toHaveLength(0);
    expect(connections.getConnectionCount('demo')).toBe(0);
  });

  it('disconnects slow consumers exceeding bufferedAmount threshold so they recover via replay', () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections, 100);
    const fake = createFakeSocket({ bufferedAmount: 256 });
    const conn = connections.register('demo', fake.socket, 0);
    conn.mode = 'LIVE';

    const sent = broadcaster.sendBallToConnection(conn, {
      ...makeBall(1),
      type: 'ball',
      createdAt: '2026-12-24T00:00:00.000Z'
    });

    expect(sent).toBe(false);
    expect(fake.sent).toHaveLength(0);
    expect(fake.closeCalls[0]?.code).toBe(1013);
    expect(connections.getConnectionCount('demo')).toBe(0);
  });

  it('terminates dead clients that fail to respond to heartbeat pings', async () => {
    const srv = await startTestServer({
      heartbeatIntervalMs: 40,
      matchExists: async () => true,
      replayOptions: { fetchBatch: async () => [] }
    });
    activeServers.push(srv);

    const client = await connectClient(`ws://127.0.0.1:${srv.port}/ws?matchId=demo&since=0`);
    // Override ws auto-pong so this client simulates a hung network socket.
    (client.ws as unknown as { pong: () => void }).pong = () => undefined;

    expect(srv.hub.getConnectionCount('demo')).toBe(1);
    await wait(160);
    expect(srv.hub.getConnectionCount('demo')).toBe(0);
  });

  it('fans out a live ball to 50 simultaneous clients with zero drops, zero duplicates, and <1s latency', async () => {
    const srv = await startTestServer({
      matchExists: async () => true,
      replayOptions: { fetchBatch: async () => [] }
    });
    activeServers.push(srv);

    const clients = await Promise.all(
      Array.from({ length: 50 }, () =>
        connectClient(`ws://127.0.0.1:${srv.port}/ws?matchId=demo&since=0`)
      )
    );
    await wait(60);

    expect(srv.hub.getConnectionCount('demo')).toBe(50);

    const startedAt = Date.now();
    const sentCount = srv.hub.broadcastBall(makeBall(42, 'demo'));
    expect(sentCount).toBe(50);

    const deadline = Date.now() + 1000;
    while (
      Date.now() < deadline &&
      clients.some((c) => c.messages.length < 1)
    ) {
      await wait(5);
    }
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1000);
    for (const c of clients) {
      expect(c.messages).toHaveLength(1);
      expect(c.messages[0].type).toBe('ball');
      expect(c.messages[0].seq).toBe(42);
      c.ws.close();
    }
  });

  it('defers leaderboard invalidation signals arriving mid-replay and delivers them on transition to LIVE', async () => {
    const connections = new ConnectionManager();
    const broadcaster = new BallBroadcaster(connections);
    const fake = createFakeSocket();
    const conn = connections.register('demo', fake.socket, 0);

    await replayMissedBalls(conn, connections, broadcaster, {
      batchSize: 2,
      fetchBatch: async (_matchId, afterSeq, limit) => {
        if (afterSeq === 0) {
          // Leaderboard update fires while this client is still REPLAYING.
          broadcaster.publishLeaderboard('demo', 1);
          return [makeBall(1), makeBall(2)].slice(0, limit);
        }
        return [];
      }
    });

    const parsed = fake.sent.map((raw) => JSON.parse(raw) as { type: string; seq?: number; cycleId?: number });
    expect(parsed.map((m) => m.type)).toEqual(['ball', 'ball', 'leaderboard']);
    expect(parsed[0].seq).toBe(1);
    expect(parsed[1].seq).toBe(2);
    expect(parsed[2]).toEqual({ type: 'leaderboard', matchId: 'demo', cycleId: 1 });
    expect(conn.mode).toBe('LIVE');
    expect(conn.pendingLeaderboardCycleId).toBeNull();
  });
});
