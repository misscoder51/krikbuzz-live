import { describe, expect, it } from 'vitest';
import {
  calculatePredictionPoints,
  classifyRunsBucket,
  getOpenPredictionTarget,
  sumOverRuns
} from '../src/cricket/predictions';

describe('Pure prediction logic (buckets, points, and open target)', () => {
  it('classifies run totals into exact buckets 0-5, 6-10, and 11+', () => {
    expect(classifyRunsBucket(0)).toBe('0-5');
    expect(classifyRunsBucket(5)).toBe('0-5');
    expect(classifyRunsBucket(6)).toBe('6-10');
    expect(classifyRunsBucket(10)).toBe('6-10');
    expect(classifyRunsBucket(11)).toBe('11+');
    expect(classifyRunsBucket(24)).toBe('11+');
  });

  it('awards 10 points for exact, 3 for adjacent, and 0 otherwise across all bucket pairs', () => {
    // Actual 0-5 (e.g., 4 runs)
    expect(calculatePredictionPoints('0-5', 4)).toEqual({ actualBucket: '0-5', points: 10 });
    expect(calculatePredictionPoints('6-10', 4)).toEqual({ actualBucket: '0-5', points: 3 });
    expect(calculatePredictionPoints('11+', 4)).toEqual({ actualBucket: '0-5', points: 0 });

    // Actual 6-10 (e.g., 8 runs)
    expect(calculatePredictionPoints('6-10', 8)).toEqual({ actualBucket: '6-10', points: 10 });
    expect(calculatePredictionPoints('0-5', 8)).toEqual({ actualBucket: '6-10', points: 3 });
    expect(calculatePredictionPoints('11+', 8)).toEqual({ actualBucket: '6-10', points: 3 });

    // Actual 11+ (e.g., 14 runs)
    expect(calculatePredictionPoints('11+', 14)).toEqual({ actualBucket: '11+', points: 10 });
    expect(calculatePredictionPoints('6-10', 14)).toEqual({ actualBucket: '11+', points: 3 });
    expect(calculatePredictionPoints('0-5', 14)).toEqual({ actualBucket: '11+', points: 0 });
  });

  it('sums totalRuns across legal deliveries, wides, and no-balls', () => {
    expect(
      sumOverRuns([
        { totalRuns: 1 }, // legal single
        { totalRuns: 1 }, // wide
        { totalRuns: 5 }, // no-ball + 4
        { totalRuns: 0 }, // wicket/dot
        { totalRuns: 4 }  // four
      ])
    ).toBe(11);
  });

  it('determines the single next unstarted over across every match phase', () => {
    // Before ball 1 of innings 1 -> (1, 1) is open
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 1, currentOver: 1, oversPerInnings: 5, status: 'LIVE' },
        []
      )
    ).toEqual({ isOpen: true, cycleId: 1, innings: 1, over: 1, reason: 'OPEN' });

    // After ball 1 of over 1 -> (1, 2) is open
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 1, currentOver: 1, oversPerInnings: 5, status: 'LIVE' },
        [{ innings: 1, overNumber: 1 }]
      )
    ).toEqual({ isOpen: true, cycleId: 1, innings: 1, over: 2, reason: 'OPEN' });

    // Right after over 1 finishes (cursor moved to over 2, 0 balls in over 2) -> (1, 2) stays open
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 1, currentOver: 2, oversPerInnings: 5, status: 'LIVE' },
        [{ innings: 1, overNumber: 1 }]
      )
    ).toEqual({ isOpen: true, cycleId: 1, innings: 1, over: 2, reason: 'OPEN' });

    // Final over 5 started -> no open over remaining in this innings
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 1, currentOver: 5, oversPerInnings: 5, status: 'LIVE' },
        [{ innings: 1, overNumber: 5 }]
      )
    ).toEqual({
      isOpen: false,
      cycleId: 1,
      innings: 1,
      over: null,
      reason: 'INNINGS_FINAL_OVER_STARTED'
    });

    // Innings 2 just started (0 balls in innings 2) -> (2, 1) opens
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 2, currentOver: 1, oversPerInnings: 5, status: 'LIVE' },
        [{ innings: 1, overNumber: 5 }]
      )
    ).toEqual({ isOpen: true, cycleId: 1, innings: 2, over: 1, reason: 'OPEN' });

    // Completed match -> closed
    expect(
      getOpenPredictionTarget(
        { cycleId: 1, currentInnings: 2, currentOver: 5, oversPerInnings: 5, status: 'COMPLETED' },
        [{ innings: 2, overNumber: 5 }]
      )
    ).toEqual({
      isOpen: false,
      cycleId: 1,
      innings: null,
      over: null,
      reason: 'MATCH_COMPLETED'
    });
  });
});
