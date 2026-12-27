import { describe, expect, it } from 'vitest';
import {
  DEMO_MATCH_CONFIG,
  getDemoScriptDelivery
} from '../src/cricket/demoConfig';
import {
  calculateDeliveryRuns,
  createInitialMatchState,
  processDelivery,
  reconstructMatchState,
  resolveStrikeRotation,
  startNextCycle
} from '../src/cricket/engine';
import {
  buildMatchScorecard,
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers
} from '../src/cricket/scorecard';
import { StoredBallRecord } from '../src/cricket/types';

function runDeliveries(
  count: number,
  eventFactory: (index: number) => Parameters<typeof processDelivery>[2],
  startState = createInitialMatchState(DEMO_MATCH_CONFIG, 1)
) {
  let state = startState;
  const balls: StoredBallRecord[] = [];
  let seq = 1;
  let lastResult: ReturnType<typeof processDelivery> | null = null;

  for (let i = 0; i < count; i += 1) {
    lastResult = processDelivery(DEMO_MATCH_CONFIG, state, eventFactory(i));
    balls.push({
      ...lastResult.ball,
      id: `ball-${seq}`,
      seq,
      createdAt: new Date('2026-12-23T00:00:00Z')
    });
    seq += 1;
    state = lastResult.nextState;
    if (lastResult.matchEnded) {
      break;
    }
  }

  return { state, balls, lastResult };
}

describe('Pure cricket scoring engine', () => {
  it('calculates dot, single, double, triple, four, and six runs accurately', () => {
    for (const runs of [0, 1, 2, 3, 4, 6]) {
      const computed = calculateDeliveryRuns({ batterRuns: runs });
      expect(computed).toEqual({
        batterRuns: runs,
        extraRuns: 0,
        totalRuns: runs,
        extraType: null,
        isLegal: true
      });
    }
  });

  it('handles wides and no-balls (including batter runs off a no-ball) without double counting', () => {
    const wide = calculateDeliveryRuns({ batterRuns: 3, extraType: 'WIDE', extraRuns: 1 });
    expect(wide).toEqual({
      batterRuns: 0,
      extraRuns: 1,
      totalRuns: 1,
      extraType: 'WIDE',
      isLegal: false
    });

    const noBallDot = calculateDeliveryRuns({ batterRuns: 0, extraType: 'NO_BALL' });
    expect(noBallDot).toEqual({
      batterRuns: 0,
      extraRuns: 1,
      totalRuns: 1,
      extraType: 'NO_BALL',
      isLegal: false
    });

    const noBallFour = calculateDeliveryRuns({
      batterRuns: 4,
      extraType: 'NO_BALL',
      extraRuns: 1
    });
    expect(noBallFour).toEqual({
      batterRuns: 4,
      extraRuns: 1,
      totalRuns: 5,
      extraType: 'NO_BALL',
      isLegal: false
    });
  });

  it('rotates strike for odd runs, ignores illegal penalty for rotation, handles wickets, and swaps at over end', () => {
    // Odd normal run swaps strike.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'B', nonStriker: 'A' });

    // Even normal run keeps strike.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 2,
        extraRuns: 0,
        extraType: null,
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'A', nonStriker: 'B' });

    // Standard wide (1 extra) does NOT swap strike.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'A', nonStriker: 'B' });

    // No-ball + 1 batter run DOES swap (penalty ignored, batter run is odd).
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 1,
        extraRuns: 1,
        extraType: 'NO_BALL',
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'B', nonStriker: 'A' });

    // No-ball + 0 batter runs does NOT swap.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'NO_BALL',
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'A', nonStriker: 'B' });

    // Wicket on 6th legal ball: incoming batter C replaces A at striker end, then over end swaps to B facing.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        dismissedEnd: 'STRIKER',
        incomingBatter: 'C',
        overCompleted: true
      })
    ).toEqual({ striker: 'B', nonStriker: 'C' });

    // Run-out at non-striker end replaces non-striker with incoming batter.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        dismissedEnd: 'NON_STRIKER',
        incomingBatter: 'C',
        overCompleted: false
      })
    ).toEqual({ striker: 'A', nonStriker: 'C' });

    // Regression: run-out AFTER crossing (odd batterRuns = 1) must replace the dismissed batter (A),
    // not the surviving partner (B) who crossed to the striker's end.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        dismissedEnd: 'STRIKER',
        incomingBatter: 'C',
        overCompleted: false
      })
    ).toEqual({ striker: 'B', nonStriker: 'C' });

    // Non-striker run-out AFTER crossing (odd batterRuns = 1) replaces B (now at striker end) with C.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 1,
        extraRuns: 0,
        extraType: null,
        isWicket: true,
        dismissedEnd: 'NON_STRIKER',
        incomingBatter: 'C',
        overCompleted: false
      })
    ).toEqual({ striker: 'C', nonStriker: 'A' });

    // Wide with 2 total extras (1 penalty + 1 completed run) rotates strike; wide with 3 total extras does not.
    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 2,
        extraType: 'WIDE',
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'B', nonStriker: 'A' });

    expect(
      resolveStrikeRotation({
        striker: 'A',
        nonStriker: 'B',
        batterRuns: 0,
        extraRuns: 3,
        extraType: 'WIDE',
        isWicket: false,
        dismissedEnd: 'STRIKER',
        incomingBatter: null,
        overCompleted: false
      })
    ).toEqual({ striker: 'A', nonStriker: 'B' });
  });

  it('distinguishes deliveryNumber from legalBallNumber and completes an over only after 6 legal balls', () => {
    const initial = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    const r1 = processDelivery(DEMO_MATCH_CONFIG, initial, {
      batterRuns: 0,
      extraType: 'WIDE',
      extraRuns: 1
    });
    expect(r1.ball.overNumber).toBe(1);
    expect(r1.ball.deliveryNumber).toBe(1);
    expect(r1.ball.legalBallNumber).toBeNull();
    expect(r1.nextState.legalBallsInOver).toBe(0);
    expect(r1.nextState.deliveryIndex).toBe(1);

    const r2 = processDelivery(DEMO_MATCH_CONFIG, r1.nextState, {
      batterRuns: 4,
      extraType: 'NO_BALL',
      extraRuns: 1
    });
    expect(r2.ball.deliveryNumber).toBe(2);
    expect(r2.ball.legalBallNumber).toBeNull();
    expect(r2.nextState.legalBallsInOver).toBe(0);
    expect(r2.nextState.totalRuns).toBe(6);

    const afterSixLegal = runDeliveries(6, () => ({ batterRuns: 0 }), r2.nextState);
    expect(afterSixLegal.balls[0].deliveryNumber).toBe(3);
    expect(afterSixLegal.balls[0].legalBallNumber).toBe(1);
    expect(afterSixLegal.balls[5].deliveryNumber).toBe(8);
    expect(afterSixLegal.balls[5].legalBallNumber).toBe(6);
    expect(afterSixLegal.state.overNumber).toBe(2);
    expect(afterSixLegal.state.legalBallsInOver).toBe(0);
    expect(afterSixLegal.state.deliveryIndex).toBe(0);
    expect(afterSixLegal.state.bowler).not.toBe(initial.bowler);
  });

  it('brings in the next batter on wicket and ends the innings at 10 wickets', () => {
    const initial = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    const firstWicket = processDelivery(DEMO_MATCH_CONFIG, initial, {
      batterRuns: 0,
      isWicket: true,
      wicketType: 'CAUGHT'
    });
    expect(firstWicket.ball.dismissedBatter).toBe(DEMO_MATCH_CONFIG.teamA.battingOrder[0]);
    expect(firstWicket.nextState.striker).toBe(DEMO_MATCH_CONFIG.teamA.battingOrder[2]);
    expect(firstWicket.nextState.wickets).toBe(1);

    const allOut = runDeliveries(10, () => ({
      batterRuns: 0,
      isWicket: true,
      wicketType: 'BOWLED'
    }));
    expect(allOut.balls).toHaveLength(10);
    expect(allOut.lastResult?.inningsEnded).toBe(true);
    expect(allOut.lastResult?.matchEnded).toBe(false);
    expect(allOut.state.innings).toBe(2);
    expect(allOut.state.target).toBe(1);
    expect(allOut.state.wickets).toBe(0);
    expect(allOut.state.overNumber).toBe(1);
  });

  it('ends innings 1 after 5 overs, sets target = total + 1, and ends innings 2 when target is reached', () => {
    const innings1 = runDeliveries(30, () => ({ batterRuns: 2 }));
    expect(innings1.state.innings).toBe(2);
    expect(innings1.state.target).toBe(61);
    expect(innings1.state.legalBallsInInnings).toBe(0);
    expect(innings1.state.striker).toBe(DEMO_MATCH_CONFIG.teamB.battingOrder[0]);

    // Reach 61 in 11 legal deliveries (ten 6s + one 1).
    const chase = runDeliveries(
      15,
      (i) => ({ batterRuns: i < 10 ? 6 : 1 }),
      innings1.state
    );
    expect(chase.balls).toHaveLength(11);
    expect(chase.lastResult?.inningsEnded).toBe(true);
    expect(chase.lastResult?.matchEnded).toBe(true);
    expect(chase.state.status).toBe('COMPLETED');
    expect(chase.state.totalRuns).toBe(61);
  });

  it('formats overs in cricket notation and guards against division by zero', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(3)).toBe('0.3');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(8)).toBe('1.2');
    expect(formatOvers(30)).toBe('5.0');

    expect(calculateRunRate(10, 0)).toBe(0);
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(9, 12)).toBe(4.5);

    expect(calculateRequiredRunRate(0, 5)).toBe(0);
    expect(calculateRequiredRunRate(10, 0)).toBeNull();
    expect(calculateRequiredRunRate(12, 12)).toBe(6);
  });

  it('plays the complete deterministic demo script across both innings and derives accurate scorecards', () => {
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    const balls: StoredBallRecord[] = [];
    let seq = 1;

    while (state.status !== 'COMPLETED') {
      const event = getDemoScriptDelivery(state.innings, state.scriptPosition);
      const res = processDelivery(DEMO_MATCH_CONFIG, state, event);
      balls.push({
        ...res.ball,
        id: `demo-ball-${seq}`,
        seq,
        createdAt: new Date('2026-12-23T00:00:00Z')
      });
      seq += 1;
      state = res.nextState;
      expect(seq).toBeLessThan(100);
    }

    const scorecard = buildMatchScorecard(
      DEMO_MATCH_CONFIG,
      {
        matchId: DEMO_MATCH_CONFIG.id,
        cycleId: state.cycleId,
        status: state.status,
        currentInnings: state.innings,
        currentStriker: state.striker,
        currentNonStriker: state.nonStriker,
        currentBowler: state.bowler
      },
      balls
    );

    expect(scorecard.innings).toHaveLength(2);
    expect(scorecard.innings[0].totalRuns).toBe(58);
    expect(scorecard.innings[0].wickets).toBe(3);
    expect(scorecard.innings[0].overs).toBe('5.0');
    expect(scorecard.innings[1].target).toBe(59);
    expect(scorecard.innings[1].totalRuns).toBe(59);
    expect(scorecard.innings[1].wickets).toBe(2);
    expect(scorecard.innings[1].overs).toBe('4.5');
    expect(scorecard.innings[1].runsRequired).toBe(0);
    expect(scorecard.innings[1].ballsRemaining).toBe(1);
    expect(scorecard.resultSummary).toBe('Crestwood Blazers won by 8 wickets');

    // Run-out in innings 2 must not be credited as a bowler wicket.
    const innings2BowlerWickets = scorecard.innings[1].bowlers.reduce(
      (sum, bowler) => sum + bowler.wickets,
      0
    );
    expect(innings2BowlerWickets).toBe(1);

    // State reconstruction from persisted balls matches final state identically.
    const reconstructed = reconstructMatchState(DEMO_MATCH_CONFIG, 1, balls);
    expect(reconstructed).toEqual(state);

    // Starting next cycle resets match state cleanly with cycleId incremented.
    const nextCycle = startNextCycle(DEMO_MATCH_CONFIG, 1);
    expect(nextCycle.cycleId).toBe(2);
    expect(nextCycle.innings).toBe(1);
    expect(nextCycle.totalRuns).toBe(0);
    expect(nextCycle.status).toBe('LIVE');
  });
});
