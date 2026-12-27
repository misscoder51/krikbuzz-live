import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from './HomePage';
import type { MatchBallItem, MatchListItem } from '../types/match';

function makeSnapshot(seq: number, overrides: Partial<MatchListItem> = {}): MatchListItem {
  const score = overrides.score ?? seq;
  const wickets = overrides.wickets ?? 0;
  const currentInnings = overrides.currentInnings ?? 1;
  const target = overrides.target ?? null;
  const requiredRunRate = overrides.requiredRunRate ?? null;
  const battingTeam = overrides.battingTeam ?? 'Harbor Strikers';
  const bowlingTeam = overrides.bowlingTeam ?? 'Crestwood Blazers';
  const overs = overrides.overs ?? '0.3';
  const legalBalls = overrides.legalBalls ?? 3;
  const runRate = overrides.runRate ?? 10;

  return {
    id: 'demo',
    title: 'Harbor Strikers vs Crestwood Blazers',
    teamA: 'Harbor Strikers',
    teamB: 'Crestwood Blazers',
    oversPerInnings: 5,
    totalInnings: 2,
    cycleId: overrides.cycleId ?? 1,
    currentInnings,
    battingTeam,
    bowlingTeam,
    score,
    wickets,
    overs,
    legalBalls,
    runRate,
    target,
    runsRequired: overrides.runsRequired ?? null,
    ballsRemaining: overrides.ballsRemaining ?? null,
    requiredRunRate,
    status: overrides.status ?? 'LIVE',
    currentStriker: 'Aarav Mehta',
    currentNonStriker: 'Rohan Kulkarni',
    currentBowler: 'Nitin Bose',
    resultSummary: overrides.resultSummary ?? null,
    lastBallSeq: overrides.lastBallSeq ?? seq,
    scorecard: {
      matchId: 'demo',
      cycleId: overrides.cycleId ?? 1,
      status: overrides.status ?? 'LIVE',
      currentInnings,
      battingTeam,
      bowlingTeam,
      totalRuns: score,
      wickets,
      legalBalls,
      overs,
      runRate,
      target,
      runsRequired: overrides.runsRequired ?? null,
      ballsRemaining: overrides.ballsRemaining ?? null,
      requiredRunRate,
      currentStriker: 'Aarav Mehta',
      currentNonStriker: 'Rohan Kulkarni',
      currentBowler: 'Nitin Bose',
      resultSummary: overrides.resultSummary ?? null,
      innings: [
        {
          innings: 1,
          battingTeam: 'Harbor Strikers',
          bowlingTeam: 'Crestwood Blazers',
          totalRuns: currentInnings === 1 ? score : 58,
          wickets: currentInnings === 1 ? wickets : 3,
          legalBalls: currentInnings === 1 ? legalBalls : 30,
          overs: currentInnings === 1 ? overs : '5.0',
          runRate: currentInnings === 1 ? runRate : 11.6,
          target: null,
          runsRequired: null,
          ballsRemaining: null,
          requiredRunRate: null,
          batters: [],
          bowlers: []
        },
        ...(currentInnings === 2
          ? [
              {
                innings: 2,
                battingTeam: 'Crestwood Blazers',
                bowlingTeam: 'Harbor Strikers',
                totalRuns: score,
                wickets,
                legalBalls,
                overs,
                runRate,
                target,
                runsRequired: overrides.runsRequired ?? null,
                ballsRemaining: overrides.ballsRemaining ?? null,
                requiredRunRate,
                batters: [],
                bowlers: []
              }
            ]
          : [])
      ]
    }
  };
}

function makeBall(seq: number, overrides: Partial<MatchBallItem> = {}): MatchBallItem {
  return {
    id: `b-${seq}`,
    seq,
    matchId: 'demo',
    cycleId: 1,
    innings: 1,
    overNumber: 1,
    deliveryNumber: 1,
    legalBallNumber: 1,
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
    createdAt: '2026-12-27T10:00:00.000Z',
    ...overrides
  };
}

class ControlledMockWebSocket {
  public static instances: ControlledMockWebSocket[] = [];
  public readyState = 0;
  public onopen: ((e: unknown) => void) | null = null;
  public onmessage: ((e: { data: unknown }) => void) | null = null;
  public onerror: ((e: unknown) => void) | null = null;
  public onclose: ((e: { code?: number }) => void) | null = null;

  constructor(public readonly url: string) {
    ControlledMockWebSocket.instances.push(this);
  }

  public open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  public receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  public drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }

  public close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }
}

describe('HomePage Phase 7.2 scoreboard snapshot & cold-start optimization', () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    ControlledMockWebSocket.instances = [];
    globalThis.WebSocket = ControlledMockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('loads matches once + tail=30 once, skips duplicate initial CONNECTED fetch, applies server snapshots per ball with 0 HTTP calls, ignores stale balls, coalesces legacy fallback, and refreshes on real reconnect', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let matchesCalls = 0;
    const ballsUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/matches') {
        matchesCalls += 1;
        return new Response(
          JSON.stringify({ matches: [makeSnapshot(100, { score: 12, overs: '1.0', legalBalls: 6 })] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/balls')) {
        ballsUrls.push(url);
        return new Response(
          JSON.stringify({ balls: [makeBall(100, { overNumber: 1, deliveryNumber: 6, legalBallNumber: 6 })] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/leaderboard')) {
        return new Response(JSON.stringify({ matchId: 'demo', cycleId: 1, entries: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('/chat')) {
        return new Response(JSON.stringify({ messages: [], nextBefore: null, hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('/commentary')) {
        return new Response(JSON.stringify({ commentaries: [], hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<HomePage />);

    // 1. Initial load fetches GET /api/matches ONCE and ?tail=30 ONCE (never ?since=0!)
    await waitFor(() => {
      expect(ControlledMockWebSocket.instances).toHaveLength(1);
    });
    expect(matchesCalls).toBe(1);
    expect(ballsUrls).toEqual(['/api/matches/demo/balls?tail=30&beforeSeq=100']);
    // WS checkpoint advanced to exact snapshot watermark seq=100 before connecting!
    expect(ControlledMockWebSocket.instances[0].url).toContain('since=100');

    // 2. Initial CONNECTED must NOT trigger a redundant GET /api/matches
    act(() => {
      ControlledMockWebSocket.instances[0].open();
    });
    expect(matchesCalls).toBe(1);

    // 3. Incoming live balls WITH server scoreboard snapshot update UI with ZERO HTTP calls
    act(() => {
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(101, { batterRuns: 4, totalRuns: 4 }),
        scoreboard: makeSnapshot(101, { score: 16, wickets: 0, overs: '1.1', legalBalls: 7 })
      });
    });
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '16/0')).toBeInTheDocument();
    expect(matchesCalls).toBe(1);

    // 4. Duplicate & out-of-order stale ball must NOT regress scoreboard
    act(() => {
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(101),
        scoreboard: makeSnapshot(101, { score: 99 })
      });
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(99),
        scoreboard: makeSnapshot(99, { score: 5 })
      });
    });
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '16/0')).toBeInTheDocument();
    expect(matchesCalls).toBe(1);

    // 5. Innings 2 chase transition with target & RRR via snapshot (0 HTTP calls)
    act(() => {
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(102, { innings: 2, batterRuns: 2, totalRuns: 2 }),
        scoreboard: makeSnapshot(102, {
          currentInnings: 2,
          battingTeam: 'Crestwood Blazers',
          bowlingTeam: 'Harbor Strikers',
          score: 2,
          wickets: 0,
          overs: '0.1',
          legalBalls: 1,
          target: 59,
          runsRequired: 57,
          ballsRemaining: 29,
          requiredRunRate: 11.79
        })
      });
    });
    expect(screen.getByText('59')).toBeInTheDocument();
    expect(screen.getByText('11.79')).toBeInTheDocument();
    expect(matchesCalls).toBe(1);

    // 6. Legacy balls WITHOUT embedded scoreboard coalesce into ONE fallback GET /api/matches
    act(() => {
      ControlledMockWebSocket.instances[0].receive({ type: 'ball', ...makeBall(103) });
      ControlledMockWebSocket.instances[0].receive({ type: 'ball', ...makeBall(104) });
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(matchesCalls).toBe(2);

    // 7. Real disconnect followed by reconnect refreshes authoritative scoreboard!
    act(() => {
      ControlledMockWebSocket.instances[0].drop();
    });
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(ControlledMockWebSocket.instances).toHaveLength(2);
    expect(ControlledMockWebSocket.instances[1].url).toContain('since=104');
    act(() => {
      ControlledMockWebSocket.instances[1].open();
    });
    await waitFor(() => {
      expect(matchesCalls).toBe(3);
    });
  });

  it('eliminates the init race when seq=101 (and multiple balls + innings transition) commit between snapshot=100 and tail fetch', async () => {
    const ballsUrls: string[] = [];
    let matchesCallCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/matches') {
        matchesCallCount += 1;
        // Call 1: snapshot at seq=100 (Innings 1, 56/3)
        // Call 2+: post-replay coalesced authoritative snapshot reflects seq=101 (58/3)
        const snap =
          matchesCallCount === 1
            ? makeSnapshot(100, { score: 56, wickets: 3, overs: '4.5', legalBalls: 29, lastBallSeq: 100 })
            : makeSnapshot(101, { score: 58, wickets: 3, overs: '5.0', legalBalls: 30, lastBallSeq: 101 });
        return new Response(JSON.stringify({ matches: [snap] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('/balls')) {
        ballsUrls.push(url);
        // Simulate server honoring beforeSeq=100 even though seq=101 already committed!
        return new Response(
          JSON.stringify({ balls: [makeBall(100, { overNumber: 5, deliveryNumber: 5, legalBallNumber: 5 })] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/leaderboard')) {
        return new Response(JSON.stringify({ matchId: 'demo', cycleId: 1, entries: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('/chat')) {
        return new Response(JSON.stringify({ messages: [], nextBefore: null, hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (url.includes('/commentary')) {
        return new Response(JSON.stringify({ commentaries: [], hasMore: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<HomePage />);

    await waitFor(() => {
      expect(ControlledMockWebSocket.instances).toHaveLength(1);
    });

    // Strict watermark invariants:
    expect(ballsUrls).toEqual(['/api/matches/demo/balls?tail=30&beforeSeq=100']);
    expect(ControlledMockWebSocket.instances[0].url).toContain('since=100');
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '56/3')).toBeInTheDocument();

    // WS replays seq=101 (committed during init!), then seq=102 starts Innings 2 with live snapshot
    act(() => {
      ControlledMockWebSocket.instances[0].open();
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(101, { batterRuns: 2, totalRuns: 2, overNumber: 5, deliveryNumber: 6, legalBallNumber: 6 })
      });
    });

    await waitFor(() => {
      expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '58/3')).toBeInTheDocument();
    });

    // Deliver innings transition seq=102 + seq=103 live with snapshots (no lost/double balls)
    act(() => {
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(102, { innings: 2, overNumber: 1, deliveryNumber: 1, legalBallNumber: 1, batterRuns: 4, totalRuns: 4 }),
        scoreboard: makeSnapshot(102, {
          currentInnings: 2,
          battingTeam: 'Crestwood Blazers',
          bowlingTeam: 'Harbor Strikers',
          score: 4,
          wickets: 0,
          overs: '0.1',
          legalBalls: 1,
          target: 59,
          runsRequired: 55,
          ballsRemaining: 29,
          requiredRunRate: 11.38,
          lastBallSeq: 102
        })
      });
      ControlledMockWebSocket.instances[0].receive({
        type: 'ball',
        ...makeBall(103, { innings: 2, overNumber: 1, deliveryNumber: 2, legalBallNumber: 2, batterRuns: 1, totalRuns: 1 }),
        scoreboard: makeSnapshot(103, {
          currentInnings: 2,
          battingTeam: 'Crestwood Blazers',
          bowlingTeam: 'Harbor Strikers',
          score: 5,
          wickets: 0,
          overs: '0.2',
          legalBalls: 2,
          target: 59,
          runsRequired: 54,
          ballsRemaining: 28,
          requiredRunRate: 11.57,
          lastBallSeq: 103
        })
      });
    });
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '5/0')).toBeInTheDocument();
    expect(screen.getByText('59')).toBeInTheDocument();
  });

  it('skips tail fetch for an empty match (lastBallSeq=0) and connects WS at since=0', async () => {
    const ballsUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/matches') {
        return new Response(
          JSON.stringify({ matches: [makeSnapshot(0, { score: 0, overs: '0.0', legalBalls: 0, lastBallSeq: 0 })] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/balls')) {
        ballsUrls.push(url);
        return new Response(JSON.stringify({ balls: [] }), { status: 200 });
      }
      if (url.includes('/leaderboard')) {
        return new Response(JSON.stringify({ matchId: 'demo', cycleId: 1, entries: [] }), { status: 200 });
      }
      if (url.includes('/chat')) {
        return new Response(JSON.stringify({ messages: [], nextBefore: null, hasMore: false }), { status: 200 });
      }
      if (url.includes('/commentary')) {
        return new Response(JSON.stringify({ commentaries: [], hasMore: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<HomePage />);

    await waitFor(() => {
      expect(ControlledMockWebSocket.instances).toHaveLength(1);
    });
    expect(ballsUrls).toEqual([]);
    expect(ControlledMockWebSocket.instances[0].url).toContain('since=0');
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '0/0')).toBeInTheDocument();
  });
});
