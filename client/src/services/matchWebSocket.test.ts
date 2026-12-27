import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildWebSocketUrl,
  computeReconnectDelay,
  getStoredLastSeq,
  MatchWebSocketClient,
  parseAndValidateBallEvent,
  setStoredLastSeq,
  type BallEvent,
  type MatchWebSocketStatus,
  type StorageLike,
  type WebSocketLike
} from './matchWebSocket';

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    }
  };
}

class FakeWebSocket implements WebSocketLike {
  public readyState = 0;
  public onopen: ((event: unknown) => void) | null = null;
  public onmessage: ((event: { data: unknown }) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;
  public onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  public closed = false;

  constructor(public readonly url: string) {}

  public open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  public receive(payload: unknown) {
    this.onmessage?.({
      data: typeof payload === 'string' ? payload : JSON.stringify(payload)
    });
  }

  public drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }

  public close(code = 1000) {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function makeBallEvent(seq: number, matchId = 'demo'): BallEvent {
  return {
    type: 'ball',
    seq,
    id: `id-${seq}`,
    matchId,
    cycleId: 1,
    innings: 1,
    overNumber: 1,
    deliveryNumber: seq,
    legalBallNumber: seq,
    striker: 'Aarav Mehta',
    nonStriker: 'Rohan Kulkarni',
    bowler: 'Nitin Bose',
    batterRuns: 1,
    extraRuns: 0,
    totalRuns: 1,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    createdAt: '2026-12-24T00:00:00.000Z'
  };
}

describe('Frontend MatchWebSocketClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('builds exact ws/wss URLs and isolates persisted lastSeq per matchId', () => {
    expect(buildWebSocketUrl('demo', 12, { protocol: 'http:', host: 'localhost:4000' })).toBe(
      'ws://localhost:4000/ws?matchId=demo&since=12'
    );
    expect(buildWebSocketUrl('demo', 42, { protocol: 'https:', host: 'app.example.com' })).toBe(
      'wss://app.example.com/ws?matchId=demo&since=42'
    );

    const storage = createMemoryStorage();
    setStoredLastSeq('demo', 15, storage);
    setStoredLastSeq('other', 3, storage);
    expect(getStoredLastSeq('demo', storage)).toBe(15);
    expect(getStoredLastSeq('other', storage)).toBe(3);
    expect(getStoredLastSeq('missing', storage)).toBe(0);
  });

  it('computes exponential backoff with jitter capped at 30 seconds', () => {
    expect(computeReconnectDelay(0, 500, 30_000, () => 1)).toBe(500);
    expect(computeReconnectDelay(0, 500, 30_000, () => 0)).toBe(250);
    expect(computeReconnectDelay(1, 500, 30_000, () => 1)).toBe(1000);
    expect(computeReconnectDelay(10, 500, 30_000, () => 1)).toBe(30_000);
    expect(computeReconnectDelay(10, 500, 30_000, () => 0)).toBe(15_000);
  });

  it('validates payloads and suppresses malformed, duplicate, and out-of-order balls', () => {
    expect(parseAndValidateBallEvent('{bad json', 'demo')).toBeNull();
    expect(parseAndValidateBallEvent(JSON.stringify({ type: 'other', seq: 1, matchId: 'demo' }), 'demo')).toBeNull();
    expect(parseAndValidateBallEvent(JSON.stringify({ type: 'ball', seq: 0, matchId: 'demo' }), 'demo')).toBeNull();
    expect(parseAndValidateBallEvent(JSON.stringify(makeBallEvent(1, 'other')), 'demo')).toBeNull();

    const sockets: FakeWebSocket[] = [];
    const received: number[] = [];
    const storage = createMemoryStorage();

    const client = new MatchWebSocketClient({
      matchId: 'demo',
      storage,
      location: { protocol: 'http:', host: 'localhost:4000' },
      createSocket: (url) => {
        const s = new FakeWebSocket(url);
        sockets.push(s);
        return s;
      },
      onBall: (ball) => {
        received.push(ball.seq);
      }
    });

    client.connect();
    expect(sockets[0].url).toBe('ws://localhost:4000/ws?matchId=demo&since=0');
    sockets[0].open();

    sockets[0].receive('{not-json');
    sockets[0].receive(makeBallEvent(1));
    sockets[0].receive(makeBallEvent(1)); // duplicate
    sockets[0].receive(makeBallEvent(5)); // non-contiguous gap allowed!
    sockets[0].receive(makeBallEvent(3)); // older / out-of-order

    expect(received).toEqual([1, 5]);
    expect(getStoredLastSeq('demo', storage)).toBe(5);
  });

  it('reconnects automatically with preserved lastSeq and stops after intentional disconnect', () => {
    const sockets: FakeWebSocket[] = [];
    const states: MatchWebSocketStatus['state'][] = [];
    const storage = createMemoryStorage();

    const client = new MatchWebSocketClient({
      matchId: 'demo',
      storage,
      location: { protocol: 'http:', host: 'localhost:4000' },
      initialBackoffMs: 500,
      maxBackoffMs: 30_000,
      random: () => 1,
      createSocket: (url) => {
        const s = new FakeWebSocket(url);
        sockets.push(s);
        return s;
      },
      onBall: () => undefined,
      onStatusChange: (status) => {
        states.push(status.state);
      }
    });

    client.connect();
    sockets[0].open();
    sockets[0].receive(makeBallEvent(7));
    expect(client.getStatus().lastSeq).toBe(7);

    // Unexpected network drop -> schedules reconnect with since=7
    sockets[0].drop(1006);
    expect(client.getStatus().state).toBe('RECONNECTING');
    expect(client.getStatus().reconnectAttempts).toBe(1);

    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toBe('ws://localhost:4000/ws?matchId=demo&since=7');

    sockets[1].open();
    expect(client.getStatus().state).toBe('CONNECTED');
    expect(client.getStatus().reconnectAttempts).toBe(0);

    // Intentional disconnect must NOT schedule a reconnect.
    client.disconnect();
    expect(client.getStatus().state).toBe('DISCONNECTED');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });

  it('advances lastSeq strictly forward via advanceLastSeq and uses it for the initial WS URL', () => {
    const sockets: FakeWebSocket[] = [];
    const storage = createMemoryStorage();
    setStoredLastSeq('demo', 20, storage);

    const client = new MatchWebSocketClient({
      matchId: 'demo',
      storage,
      location: { protocol: 'http:', host: 'localhost:4000' },
      createSocket: (url) => {
        const s = new FakeWebSocket(url);
        sockets.push(s);
        return s;
      },
      onBall: () => undefined
    });

    client.advanceLastSeq(10); // older -> ignored
    expect(client.getStatus().lastSeq).toBe(20);
    client.advanceLastSeq(55); // newer -> accepted & persisted
    expect(client.getStatus().lastSeq).toBe(55);
    expect(getStoredLastSeq('demo', storage)).toBe(55);

    client.connect();
    expect(sockets[0].url).toBe('ws://localhost:4000/ws?matchId=demo&since=55');
  });
});
