import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Leaderboard } from './Leaderboard';
import { PredictionPanel } from './PredictionPanel';

describe('PredictionPanel and Leaderboard components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows an authenticated FAN to select a bucket and submit a prediction', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            matchId: 'demo',
            cycleId: 1,
            openTarget: { isOpen: true, cycleId: 1, innings: 1, over: 2, reason: 'OPEN' },
            predictions: []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'pred-1',
            matchId: 'demo',
            cycleId: 1,
            innings: 1,
            over: 2,
            bucket: '6-10',
            status: 'PENDING',
            points: 0,
            actualRuns: null,
            scoredAt: null,
            createdAt: '2026-12-24T00:00:00.000Z'
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      );

    render(
      <PredictionPanel
        matchId="demo"
        user={{ id: 'u1', email: 'fan@example.com', name: 'Fan One', role: 'FAN' }}
        token="jwt-token"
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Innings 1, Over 2/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('radio', { name: /6–10 runs/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit prediction/i }));

    await waitFor(() => {
      expect(screen.getByText(/Prediction locked in/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /prediction submitted/i })).toBeDisabled();
  });

  it('disables prediction submission for ADMIN accounts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          matchId: 'demo',
          cycleId: 1,
          openTarget: { isOpen: true, cycleId: 1, innings: 1, over: 2, reason: 'OPEN' },
          predictions: []
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(
      <PredictionPanel
        matchId="demo"
        user={{ id: 'admin-1', email: 'admin@example.com', name: 'Admin', role: 'ADMIN' }}
        token="admin-jwt"
      />
    );

    expect(screen.getByText(/restricted to FAN accounts/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit prediction/i })).toBeDisabled();
  });

  it('renders leaderboard entries and highlights the current user', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          matchId: 'demo',
          cycleId: 1,
          entries: [
            {
              rank: 1,
              userId: 'u1',
              displayName: 'Asha',
              totalPoints: 13,
              correctPredictions: 1,
              predictionCount: 2
            },
            {
              rank: 2,
              userId: 'u2',
              displayName: 'Vikram',
              totalPoints: 3,
              correctPredictions: 0,
              predictionCount: 1
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<Leaderboard matchId="demo" currentUserId="u1" />);

    await waitFor(() => {
      expect(screen.getByText('Asha')).toBeInTheDocument();
    });
    expect(screen.getByText('Vikram')).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('13')).toBeInTheDocument();
  });
});
