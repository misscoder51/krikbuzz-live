import {
  BallDraft,
  ComputedRuns,
  DeliveryEvent,
  ExtraType,
  MatchConfig,
  MatchEngineState,
  ProcessedDelivery,
  StoredBallRecord,
  TeamConfig,
  WicketType
} from './types';

export const LEGAL_BALLS_PER_OVER = 6;
export const MAX_WICKETS_PER_INNINGS = 10;

export function getBattingTeam(config: MatchConfig, innings: number): TeamConfig {
  return innings === 1 ? config.teamA : config.teamB;
}

export function getBowlingTeam(config: MatchConfig, innings: number): TeamConfig {
  return innings === 1 ? config.teamB : config.teamA;
}

export function getBowlerForOver(bowlingTeam: TeamConfig, overNumber: number): string {
  const index = (overNumber - 1) % bowlingTeam.bowlers.length;
  return bowlingTeam.bowlers[index];
}

export function createInitialMatchState(
  config: MatchConfig,
  cycleId = 1
): MatchEngineState {
  const battingTeam = getBattingTeam(config, 1);
  const bowlingTeam = getBowlingTeam(config, 1);

  return {
    matchId: config.id,
    cycleId,
    innings: 1,
    overNumber: 1,
    legalBallsInOver: 0,
    deliveryIndex: 0,
    scriptPosition: 0,
    totalRuns: 0,
    wickets: 0,
    legalBallsInInnings: 0,
    target: null,
    striker: battingTeam.battingOrder[0],
    nonStriker: battingTeam.battingOrder[1],
    bowler: getBowlerForOver(bowlingTeam, 1),
    nextBatterIndex: 2,
    status: 'LIVE'
  };
}

/**
 * Only normal deliveries count as legal balls.
 * Wides and no-balls do not advance the six-ball over count.
 */
export function isLegalDelivery(extraType: ExtraType | null | undefined): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

/**
 * Calculates distinct batter runs, extra runs, and total team runs for a delivery.
 * Guarantees totalRuns === batterRuns + extraRuns without double counting.
 */
export function calculateDeliveryRuns(event: DeliveryEvent): ComputedRuns {
  const extraType: ExtraType | null = event.extraType ?? null;
  const isLegal = isLegalDelivery(extraType);

  if (event.batterRuns < 0 || !Number.isInteger(event.batterRuns)) {
    throw new Error(`Invalid batterRuns value: ${event.batterRuns}`);
  }

  if (extraType === 'WIDE') {
    const extraRuns = Math.max(1, event.extraRuns ?? 1);
    if (!Number.isInteger(extraRuns)) {
      throw new Error(`Invalid wide extraRuns value: ${extraRuns}`);
    }
    // Batters cannot be credited batterRuns off a wide delivery.
    return {
      batterRuns: 0,
      extraRuns,
      totalRuns: extraRuns,
      extraType: 'WIDE',
      isLegal: false
    };
  }

  if (extraType === 'NO_BALL') {
    const extraRuns = Math.max(1, event.extraRuns ?? 1);
    if (!Number.isInteger(extraRuns)) {
      throw new Error(`Invalid no-ball extraRuns value: ${extraRuns}`);
    }
    // A no-ball always awards at least 1 extra run, plus any batter runs scored off the bat.
    return {
      batterRuns: event.batterRuns,
      extraRuns,
      totalRuns: event.batterRuns + extraRuns,
      extraType: 'NO_BALL',
      isLegal: false
    };
  }

  const extraRuns = event.extraRuns ?? 0;
  if (extraRuns < 0 || !Number.isInteger(extraRuns)) {
    throw new Error(`Invalid extraRuns value: ${extraRuns}`);
  }

  return {
    batterRuns: event.batterRuns,
    extraRuns,
    totalRuns: event.batterRuns + extraRuns,
    extraType: null,
    isLegal
  };
}

export interface StrikeRotationInput {
  striker: string;
  nonStriker: string;
  batterRuns: number;
  extraRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  dismissedEnd: 'STRIKER' | 'NON_STRIKER';
  incomingBatter: string | null;
  overCompleted: boolean;
}

/**
 * Resolves who occupies the striker and non-striker ends after a delivery.
 *
 * Rules implemented:
 * 1. Completed runs swap ends when odd:
 *    - Normal delivery: odd `batterRuns` rotates strike.
 *    - No-ball: the 1-run penalty does NOT rotate strike; only odd `batterRuns` does.
 *    - Wide: the 1-run penalty does NOT rotate strike; only odd additional wide runs (`extraRuns - 1`) do.
 * 2. Wicket replacement:
 *    - The dismissed batter (striker by default, or non-striker for non-striker run-out)
 *      is replaced by the incoming batter at their crease.
 *    - If batters crossed before a run-out (odd batterRuns), the replacement happens
 *      after the run-crossing rotation so the incoming batter takes the correct end.
 * 3. End-of-over swap:
 *    - Happens ONLY when six legal balls complete the over.
 *    - Illegal deliveries never trigger an end-of-over swap.
 */
export function resolveStrikeRotation(input: StrikeRotationInput): {
  striker: string;
  nonStriker: string;
} {
  let striker = input.striker;
  let nonStriker = input.nonStriker;
  const dismissedBatter =
    input.dismissedEnd === 'NON_STRIKER' ? input.nonStriker : input.striker;

  const crossedEnds =
    input.extraType === 'WIDE'
      ? (input.extraRuns - 1) % 2 === 1
      : input.batterRuns % 2 === 1;

  if (crossedEnds) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // Replace whichever end currently holds the dismissed batter so crossing on a run-out
  // never leaves the dismissed batter at the crease or removes the surviving partner.
  if (input.isWicket && input.incomingBatter) {
    if (nonStriker === dismissedBatter) {
      nonStriker = input.incomingBatter;
    } else {
      striker = input.incomingBatter;
    }
  }

  if (input.overCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  return { striker, nonStriker };
}

export function isInningsComplete(
  state: { innings: number; totalRuns: number; wickets: number; legalBallsInInnings: number; target: number | null },
  oversPerInnings: number
): boolean {
  const maxLegalBalls = oversPerInnings * LEGAL_BALLS_PER_OVER;

  if (state.wickets >= MAX_WICKETS_PER_INNINGS) {
    return true;
  }

  if (state.legalBallsInInnings >= maxLegalBalls) {
    return true;
  }

  if (state.innings === 2 && state.target !== null && state.totalRuns >= state.target) {
    return true;
  }

  return false;
}

/**
 * Pure state transition for a single cricket delivery.
 * Does not mutate `state` and has zero I/O or database dependencies.
 */
export function processDelivery(
  config: MatchConfig,
  state: MatchEngineState,
  event: DeliveryEvent
): ProcessedDelivery {
  if (state.status === 'COMPLETED') {
    throw new Error('Cannot process a delivery for a completed match cycle');
  }

  const runs = calculateDeliveryRuns(event);
  const deliveryNumber = state.deliveryIndex + 1;
  const legalBallNumber = runs.isLegal ? state.legalBallsInOver + 1 : null;

  const isWicket = Boolean(event.isWicket);
  const wicketType: WicketType | null = isWicket ? (event.wicketType ?? 'BOWLED') : null;
  const dismissedEnd: 'STRIKER' | 'NON_STRIKER' =
    isWicket && event.dismissedEnd === 'NON_STRIKER' ? 'NON_STRIKER' : 'STRIKER';
  const dismissedBatter = isWicket
    ? dismissedEnd === 'NON_STRIKER'
      ? state.nonStriker
      : state.striker
    : null;

  const ball: BallDraft = {
    matchId: config.id,
    cycleId: state.cycleId,
    innings: state.innings,
    overNumber: state.overNumber,
    deliveryNumber,
    legalBallNumber,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler,
    batterRuns: runs.batterRuns,
    extraRuns: runs.extraRuns,
    totalRuns: runs.totalRuns,
    extraType: runs.extraType,
    isLegal: runs.isLegal,
    isWicket,
    wicketType,
    dismissedBatter
  };

  const nextTotalRuns = state.totalRuns + runs.totalRuns;
  const nextWickets = state.wickets + (isWicket ? 1 : 0);
  const nextLegalBallsInInnings = state.legalBallsInInnings + (runs.isLegal ? 1 : 0);
  const nextLegalBallsInOver = runs.isLegal ? state.legalBallsInOver + 1 : state.legalBallsInOver;
  const overCompleted = nextLegalBallsInOver === LEGAL_BALLS_PER_OVER;

  const inningsEnded = isInningsComplete(
    {
      innings: state.innings,
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBallsInInnings: nextLegalBallsInInnings,
      target: state.target
    },
    config.oversPerInnings
  );

  // Transition to Innings 2 when Innings 1 finishes.
  if (inningsEnded && state.innings === 1 && config.totalInnings >= 2) {
    const nextBattingTeam = getBattingTeam(config, 2);
    const nextBowlingTeam = getBowlingTeam(config, 2);

    return {
      ball,
      inningsEnded: true,
      matchEnded: false,
      nextState: {
        matchId: config.id,
        cycleId: state.cycleId,
        innings: 2,
        overNumber: 1,
        legalBallsInOver: 0,
        deliveryIndex: 0,
        scriptPosition: 0,
        totalRuns: 0,
        wickets: 0,
        legalBallsInInnings: 0,
        target: nextTotalRuns + 1,
        striker: nextBattingTeam.battingOrder[0],
        nonStriker: nextBattingTeam.battingOrder[1],
        bowler: getBowlerForOver(nextBowlingTeam, 1),
        nextBatterIndex: 2,
        status: 'LIVE'
      }
    };
  }

  const battingTeam = getBattingTeam(config, state.innings);
  const bowlingTeam = getBowlingTeam(config, state.innings);

  let nextBatterIndex = state.nextBatterIndex;
  let incomingBatter: string | null = null;
  if (isWicket && !inningsEnded && nextBatterIndex < battingTeam.battingOrder.length) {
    incomingBatter = battingTeam.battingOrder[nextBatterIndex];
    nextBatterIndex += 1;
  }

  const rotated = resolveStrikeRotation({
    striker: state.striker,
    nonStriker: state.nonStriker,
    batterRuns: runs.batterRuns,
    extraRuns: runs.extraRuns,
    extraType: runs.extraType,
    isWicket,
    dismissedEnd,
    incomingBatter,
    overCompleted: overCompleted && !inningsEnded
  });

  if (inningsEnded) {
    return {
      ball,
      inningsEnded: true,
      matchEnded: true,
      nextState: {
        ...state,
        legalBallsInOver: overCompleted ? 0 : nextLegalBallsInOver,
        deliveryIndex: deliveryNumber,
        scriptPosition: state.scriptPosition + 1,
        totalRuns: nextTotalRuns,
        wickets: nextWickets,
        legalBallsInInnings: nextLegalBallsInInnings,
        striker: rotated.striker,
        nonStriker: rotated.nonStriker,
        nextBatterIndex,
        status: 'COMPLETED'
      }
    };
  }

  const nextOverNumber = overCompleted ? state.overNumber + 1 : state.overNumber;
  const nextBowler = overCompleted
    ? getBowlerForOver(bowlingTeam, nextOverNumber)
    : state.bowler;

  return {
    ball,
    inningsEnded: false,
    matchEnded: false,
    nextState: {
      ...state,
      overNumber: nextOverNumber,
      legalBallsInOver: overCompleted ? 0 : nextLegalBallsInOver,
      deliveryIndex: overCompleted ? 0 : deliveryNumber,
      scriptPosition: state.scriptPosition + 1,
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBallsInInnings: nextLegalBallsInInnings,
      striker: rotated.striker,
      nonStriker: rotated.nonStriker,
      bowler: nextBowler,
      nextBatterIndex,
      status: 'LIVE'
    }
  };
}

/**
 * Reconstructs the authoritative MatchEngineState for a cycle directly by
 * replaying persisted Ball records in ascending seq order.
 * This ensures scorecard and cursor state never drift apart after restarts.
 */
export function reconstructMatchState(
  config: MatchConfig,
  cycleId: number,
  cycleBalls: readonly StoredBallRecord[]
): MatchEngineState {
  const ordered = [...cycleBalls].sort((a, b) => a.seq - b.seq);
  let state = createInitialMatchState(config, cycleId);

  for (const ball of ordered) {
    if (state.status === 'COMPLETED') {
      break;
    }

    const dismissedEnd: 'STRIKER' | 'NON_STRIKER' =
      ball.isWicket && ball.dismissedBatter === ball.nonStriker
        ? 'NON_STRIKER'
        : 'STRIKER';

    const event: DeliveryEvent = {
      batterRuns: ball.batterRuns,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      dismissedEnd
    };

    const result = processDelivery(config, state, event);
    state = result.nextState;
  }

  return state;
}

export function startNextCycle(config: MatchConfig, completedCycleId: number): MatchEngineState {
  return createInitialMatchState(config, completedCycleId + 1);
}
