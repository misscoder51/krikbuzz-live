import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  formatDeliveryBadge,
  formatStrikeRate,
  getDisplayMatchState,
  mergeAndSortBalls,
  type MatchBallItem,
  type MatchListItem
} from '../types/match';
import { LiveScoreboard } from './LiveScoreboard';

function makeMatch(overrides: Partial<MatchListItem> = {}): MatchListItem {
  return {
    id: 'demo',
    title: 'Harbor Strikers vs Metro Royals',
    teamA: 'Harbor Strikers',
    teamB: 'Metro Royals',
    oversPerInnings: 5,
    totalInnings: 2,
    cycleId: 1,
    currentInnings: 2,
    battingTeam: 'Metro Royals',
    bowlingTeam: 'Harbor Strikers',
    score: 42,
    wickets: 2,
    overs: '3.2',
    legalBalls: 20,
    runRate: 12.6,
    target: 58,
    runsRequired: 16,
    ballsRemaining: 10,
    requiredRunRate: 9.6,
    status: 'LIVE',
    currentStriker: 'Kiran Nair',
    currentNonStriker: 'Vikram Joshi',
    currentBowler: 'Devansh Rao',
    resultSummary: null,
    scorecard: {
      matchId: 'demo',
      cycleId: 1,
      status: 'LIVE',
      currentInnings: 2,
      battingTeam: 'Metro Royals',
      bowlingTeam: 'Harbor Strikers',
      totalRuns: 42,
      wickets: 2,
      legalBalls: 20,
      overs: '3.2',
      runRate: 12.6,
      target: 58,
      runsRequired: 16,
      ballsRemaining: 10,
      requiredRunRate: 9.6,
      currentStriker: 'Kiran Nair',
      currentNonStriker: 'Vikram Joshi',
      currentBowler: 'Devansh Rao',
      resultSummary: null,
      innings: [
        {
          innings: 1,
          battingTeam: 'Harbor Strikers',
          bowlingTeam: 'Metro Royals',
          totalRuns: 57,
          wickets: 4,
          legalBalls: 30,
          overs: '5.0',
          runRate: 11.4,
          target: null,
          runsRequired: null,
          ballsRemaining: null,
          requiredRunRate: null,
          batters: [
            { name: 'Rohan Kulkarni', runs: 28, ballsFaced: 14, fours: 3, sixes: 1, isOut: false, dismissal: null }
          ],
          bowlers: [
            { name: 'Varun Menon', legalBalls: 6, overs: '1.0', runsConceded: 9, wickets: 1, wides: 1, noBalls: 0, economy: 9 }
          ]
        },
        {
          innings: 2,
          battingTeam: 'Metro Royals',
          bowlingTeam: 'Harbor Strikers',
          totalRuns: 42,
          wickets: 2,
          legalBalls: 20,
          overs: '3.2',
          runRate: 12.6,
          target: 58,
          runsRequired: 16,
          ballsRemaining: 10,
          requiredRunRate: 9.6,
          batters: [
            { name: 'Kiran Nair', runs: 24, ballsFaced: 10, fours: 2, sixes: 2, isOut: false, dismissal: null },
            { name: 'Vikram Joshi', runs: 12, ballsFaced: 7, fours: 1, sixes: 0, isOut: false, dismissal: null }
          ],
          bowlers: [
            { name: 'Devansh Rao', legalBalls: 8, overs: '1.2', runsConceded: 14, wickets: 1, wides: 1, noBalls: 1, economy: 10.5 }
          ]
        }
      ]
    },
    ...overrides
  };
}

function makeBall(overrides: Partial<MatchBallItem> = {}): MatchBallItem {
  return {
    id: 'b-1',
    seq: 1,
    matchId: 'demo',
    cycleId: 1,
    innings: 2,
    overNumber: 4,
    deliveryNumber: 1,
    legalBallNumber: 1,
    striker: 'Kiran Nair',
    nonStriker: 'Vikram Joshi',
    bowler: 'Devansh Rao',
    batterRuns: 4,
    extraRuns: 0,
    totalRuns: 4,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    createdAt: '2026-12-27T10:00:00.000Z',
    ...overrides
  };
}

describe('LiveScoreboard and match display helpers', () => {
  it('merges duplicate/out-of-order balls by permanent seq ascending', () => {
    const merged = mergeAndSortBalls(
      [makeBall({ id: 'b2', seq: 20, batterRuns: 1, totalRuns: 1 })],
      [
        makeBall({ id: 'b1', seq: 19, batterRuns: 4, totalRuns: 4 }),
        makeBall({ id: 'b2', seq: 20, batterRuns: 6, totalRuns: 6 })
      ]
    );
    expect(merged.map((b) => b.seq)).toEqual([19, 20]);
    expect(merged[1].batterRuns).toBe(6);
  });

  it('formats legal, wide, no-ball, and wicket badges accurately', () => {
    expect(formatDeliveryBadge(makeBall({ batterRuns: 0, totalRuns: 0 })).short).toBe('0');
    expect(formatDeliveryBadge(makeBall({ batterRuns: 6, totalRuns: 6 })).short).toBe('6');
    expect(
      formatDeliveryBadge(makeBall({ extraType: 'WIDE', extraRuns: 1, batterRuns: 0, totalRuns: 1, isLegal: false, legalBallNumber: null })).short
    ).toBe('Wd');
    expect(
      formatDeliveryBadge(makeBall({ extraType: 'NO_BALL', extraRuns: 1, batterRuns: 4, totalRuns: 5, isLegal: false, legalBallNumber: null })).short
    ).toBe('Nb+4');
    expect(
      formatDeliveryBadge(makeBall({ isWicket: true, wicketType: 'BOWLED', dismissedBatter: 'Kiran Nair', batterRuns: 0, totalRuns: 0 })).short
    ).toBe('W');
    expect(formatStrikeRate(24, 10)).toBe('240.0');
    expect(formatStrikeRate(0, 0)).toBe('0.0');
  });

  it('maps backend match state to LIVE, Innings break, Innings completed, and Match completed', () => {
    expect(getDisplayMatchState(makeMatch()).label).toBe('LIVE');
    expect(
      getDisplayMatchState(
        makeMatch({ currentInnings: 1, legalBalls: 30, oversPerInnings: 5, target: null })
      ).label
    ).toBe('Innings break');
    expect(
      getDisplayMatchState(
        makeMatch({ currentInnings: 2, score: 58, target: 58, status: 'LIVE' })
      ).label
    ).toBe('Innings completed');
    expect(
      getDisplayMatchState(makeMatch({ status: 'COMPLETED' })).label
    ).toBe('Match completed');
  });

  it('renders live chase scoreboard, crease stats, recent deliveries, and expandable innings breakdown', () => {
    const balls: MatchBallItem[] = [
      makeBall({ id: 'b10', seq: 10, overNumber: 4, deliveryNumber: 1, legalBallNumber: 1, batterRuns: 4, totalRuns: 4 }),
      makeBall({ id: 'b11', seq: 11, overNumber: 4, deliveryNumber: 2, legalBallNumber: null, extraType: 'WIDE', extraRuns: 1, batterRuns: 0, totalRuns: 1, isLegal: false }),
      makeBall({ id: 'b12', seq: 12, overNumber: 4, deliveryNumber: 3, legalBallNumber: 2, batterRuns: 6, totalRuns: 6 })
    ];

    render(
      <LiveScoreboard
        match={makeMatch()}
        recentBalls={balls}
        loading={false}
        error={null}
        connectionState="CONNECTED"
        lastBallSeq={12}
        onRetry={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /Harbor Strikers vs Metro Royals/i })).toBeInTheDocument();
    expect(screen.getByText('LIVE')).toBeInTheDocument();
    expect(screen.getByText('12.60')).toBeInTheDocument();
    expect(screen.getByText('58')).toBeInTheDocument();
    expect(screen.getByText('9.60')).toBeInTheDocument();
    expect(screen.getByText(/need 16 runs from 10 balls/i)).toBeInTheDocument();
    expect(screen.getByText('Kiran Nair')).toBeInTheDocument();
    expect(screen.getByText('Devansh Rao')).toBeInTheDocument();
    expect(screen.getByText('Wd')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();

    // Expand full innings scorecard and switch to Innings 1
    fireEvent.click(screen.getByRole('button', { name: /Full Innings Scorecard/i }));
    expect(screen.getByText(/Batting — Metro Royals/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Innings 1: Harbor Strikers/i }));
    expect(screen.getByText('Rohan Kulkarni')).toBeInTheDocument();
    expect(screen.getByText('Varun Menon')).toBeInTheDocument();
  });

  it('shows error state with Retry action and reconnecting notice', () => {
    const onRetry = vi.fn();
    render(
      <LiveScoreboard
        match={null}
        recentBalls={[]}
        loading={false}
        error="Network failure"
        connectionState="RECONNECTING"
        lastBallSeq={0}
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Network failure');
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders completed match result banner when resultSummary is present', () => {
    render(
      <LiveScoreboard
        match={makeMatch({ status: 'COMPLETED', resultSummary: 'Metro Royals won by 8 wickets' })}
        recentBalls={[]}
        loading={false}
        error={null}
        connectionState="CONNECTED"
        lastBallSeq={25}
        onRetry={vi.fn()}
      />
    );

    expect(screen.getByText('Match completed')).toBeInTheDocument();
    expect(screen.getByText('Metro Royals won by 8 wickets')).toBeInTheDocument();
  });
});
