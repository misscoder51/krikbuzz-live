import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

function mockSupportRequests(authHandler: (url: string, init?: RequestInit) => Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/balls')) {
      return new Response(
        JSON.stringify({ balls: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === '/api/matches') {
      return new Response(
        JSON.stringify({
          matches: [
            {
              id: 'demo',
              title: 'Harbor Strikers vs Metro Royals',
              teamA: 'Harbor Strikers',
              teamB: 'Metro Royals',
              oversPerInnings: 5,
              totalInnings: 2,
              cycleId: 1,
              currentInnings: 1,
              battingTeam: 'Harbor Strikers',
              bowlingTeam: 'Metro Royals',
              score: 14,
              wickets: 0,
              overs: '1.1',
              legalBalls: 7,
              runRate: 12,
              target: null,
              runsRequired: null,
              ballsRemaining: null,
              requiredRunRate: null,
              status: 'LIVE',
              currentStriker: 'Rohan Kulkarni',
              currentNonStriker: 'Devansh Rao',
              currentBowler: 'Varun Menon',
              resultSummary: null,
              scorecard: {
                matchId: 'demo',
                cycleId: 1,
                status: 'LIVE',
                currentInnings: 1,
                battingTeam: 'Harbor Strikers',
                bowlingTeam: 'Metro Royals',
                totalRuns: 14,
                wickets: 0,
                legalBalls: 7,
                overs: '1.1',
                runRate: 12,
                target: null,
                runsRequired: null,
                ballsRemaining: null,
                requiredRunRate: null,
                currentStriker: 'Rohan Kulkarni',
                currentNonStriker: 'Devansh Rao',
                currentBowler: 'Varun Menon',
                resultSummary: null,
                innings: [
                  {
                    innings: 1,
                    battingTeam: 'Harbor Strikers',
                    bowlingTeam: 'Metro Royals',
                    totalRuns: 14,
                    wickets: 0,
                    legalBalls: 7,
                    overs: '1.1',
                    runRate: 12,
                    target: null,
                    runsRequired: null,
                    ballsRemaining: null,
                    requiredRunRate: null,
                    batters: [],
                    bowlers: []
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/leaderboard')) {
      return new Response(
        JSON.stringify({ matchId: 'demo', cycleId: 1, entries: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/chat')) {
      return new Response(
        JSON.stringify({ messages: [], nextBefore: null, hasMore: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/commentary')) {
      return new Response(
        JSON.stringify({ commentaries: [], hasMore: false }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/predictions') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify({
          matchId: 'demo',
          cycleId: 1,
          openTarget: { isOpen: true, cycleId: 1, innings: 1, over: 2, reason: 'OPEN' },
          predictions: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return authHandler(url, init);
  });
}

describe('Krikbuzz Live frontend', () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    window.localStorage.clear();
    globalThis.WebSocket = class MockWebSocket {
      public readyState = 0;
      public onopen: (() => void) | null = null;
      public onmessage: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onclose: (() => void) | null = null;
      public close() {}
    } as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it('signs up via the real API contract, renders session state, and logs out', async () => {
    const fetchSpy = mockSupportRequests(async () =>
      new Response(
        JSON.stringify({
          token: 'jwt-token-123',
          user: {
            id: '11111111-1111-1111-1111-111111111111',
            email: 'fan@example.com',
            name: 'Cricket Fan',
            role: 'FAN'
          }
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /sign up/i }));
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Cricket Fan' } });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'fan@example.com' }
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'SecurePassword123' }
    });

    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText('Signed in')).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/signup',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: 'Cricket Fan',
          email: 'fan@example.com',
          password: 'SecurePassword123'
        })
      })
    );

    expect(screen.getByText('fan@example.com')).toBeInTheDocument();
    expect(screen.getAllByText('FAN').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Phase 1 Foundation/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/upcoming phases/i)).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /Harbor Strikers vs Metro Royals/i })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /log out/i })[0]);
    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
    expect(window.localStorage.getItem('krikbuzz_live_auth')).toBeNull();
  });

  it('displays server error message when login fails', async () => {
    mockSupportRequests(async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password'
          }
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<App />);

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'fan@example.com' }
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'WrongPassword123' }
    });
    fireEvent.click(screen.getByRole('button', { name: /log in/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password');
    });
  });

  it('shows a loading state while a login request is in flight', async () => {
    let resolveFetch!: (value: Response) => void;
    mockSupportRequests(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    render(<App />);

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'fan@example.com' }
    });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'SecurePassword123' }
    });
    fireEvent.click(screen.getByRole('button', { name: /log in/i }));

    expect(screen.getByRole('button', { name: /signing in/i })).toBeDisabled();

    resolveFetch(
      new Response(
        JSON.stringify({
          token: 'jwt-token-456',
          user: {
            id: '22222222-2222-2222-2222-222222222222',
            email: 'fan@example.com',
            name: 'Cricket Fan',
            role: 'FAN'
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await waitFor(() => {
      expect(screen.getByText('Signed in')).toBeInTheDocument();
    });
  });
});
