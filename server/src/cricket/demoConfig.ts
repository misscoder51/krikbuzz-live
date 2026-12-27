import { DeliveryEvent, MatchConfig } from './types';

export const DEMO_MATCH_ID = 'demo';
export const DEMO_DELIVERY_INTERVAL_MS = 2500;
export const DEMO_OVERS_PER_INNINGS = 5;
export const DEMO_TOTAL_INNINGS = 2;

/**
 * Clearly fictional teams and player identities created solely for
 * deterministic demo match simulation.
 */
export const DEMO_MATCH_CONFIG: MatchConfig = {
  id: DEMO_MATCH_ID,
  title: 'Krikbuzz Demo Cup: Harbor Strikers vs Crestwood Blazers',
  oversPerInnings: DEMO_OVERS_PER_INNINGS,
  totalInnings: DEMO_TOTAL_INNINGS,
  teamA: {
    name: 'Harbor Strikers',
    battingOrder: [
      'Aarav Mehta',
      'Rohan Kulkarni',
      'Kabir Sen',
      'Devansh Rao',
      'Nikhil Verma',
      'Ishaan Kapoor',
      'Pranav Joshi',
      'Siddharth Nair',
      'Tanmay Gupta',
      'Manav Bhatia',
      'Yash Deshmukh'
    ],
    bowlers: [
      'Yash Deshmukh',
      'Manav Bhatia',
      'Tanmay Gupta',
      'Siddharth Nair',
      'Pranav Joshi'
    ]
  },
  teamB: {
    name: 'Crestwood Blazers',
    battingOrder: [
      'Arjun Malhotra',
      'Vikram Iyer',
      'Kunal Sharma',
      'Ritesh Chatterjee',
      'Samarth Reddy',
      'Harshvardhan Gill',
      'Omkar Sawant',
      'Varun Menon',
      'Tejas Patil',
      'Dhruv Saxena',
      'Nitin Bose'
    ],
    bowlers: [
      'Nitin Bose',
      'Dhruv Saxena',
      'Tejas Patil',
      'Varun Menon',
      'Omkar Sawant'
    ]
  }
};

/**
 * Fixed deterministic delivery script for Innings 1 (Harbor Strikers batting).
 * Contains exactly 30 legal deliveries (5.0 overs) plus 2 wides and 2 no-balls
 * (including a no-ball with 4 batter runs), 3 wickets, and a triple.
 *
 * Total runs:
 *   Over 1 (7 deliveries: 1 wide, 6 legal): 1 + 0 + 4 + 1 + 2 + 0 + 1 = 9
 *   Over 2 (7 deliveries: 1 no-ball+4, 6 legal): 5 + 6 + 0 + W(0) + 1 + 2 + 0 = 14 (23/1)
 *   Over 3 (6 deliveries: 6 legal): 3 + 1 + 0 + 4 + W(0) + 1 = 9 (32/2)
 *   Over 4 (7 deliveries: 1 wide, 6 legal): 0 + 1 + 6 + 1 + 1 + 2 + 1 = 12 (44/2)
 *   Over 5 (7 deliveries: 1 no-ball+0, 6 legal): 1 + 4 + W(0) + 2 + 0 + 1 + 6 = 14 (58/3)
 * First innings target for Innings 2: 59
 */
export const DEMO_INNINGS_1_SCRIPT: readonly DeliveryEvent[] = [
  // Over 1
  { batterRuns: 1 },
  { batterRuns: 0, extraType: 'WIDE', extraRuns: 1 },
  { batterRuns: 0 },
  { batterRuns: 4 },
  { batterRuns: 1 },
  { batterRuns: 2 },
  { batterRuns: 0 },
  // Over 2
  { batterRuns: 4, extraType: 'NO_BALL', extraRuns: 1 },
  { batterRuns: 6 },
  { batterRuns: 0 },
  { batterRuns: 0, isWicket: true, wicketType: 'CAUGHT' },
  { batterRuns: 1 },
  { batterRuns: 2 },
  { batterRuns: 0 },
  // Over 3
  { batterRuns: 3 },
  { batterRuns: 1 },
  { batterRuns: 0 },
  { batterRuns: 4 },
  { batterRuns: 0, isWicket: true, wicketType: 'BOWLED' },
  { batterRuns: 1 },
  // Over 4
  { batterRuns: 0 },
  { batterRuns: 0, extraType: 'WIDE', extraRuns: 1 },
  { batterRuns: 6 },
  { batterRuns: 1 },
  { batterRuns: 1 },
  { batterRuns: 2 },
  { batterRuns: 1 },
  // Over 5
  { batterRuns: 0, extraType: 'NO_BALL', extraRuns: 1 },
  { batterRuns: 4 },
  { batterRuns: 0, isWicket: true, wicketType: 'LBW' },
  { batterRuns: 2 },
  { batterRuns: 0 },
  { batterRuns: 1 },
  { batterRuns: 6 }
];

/**
 * Fixed deterministic delivery script for Innings 2 (Crestwood Blazers chasing 59).
 * Contains dots, singles, doubles, triple, fours, sixes, wides, a no-ball, and wickets.
 *
 * Over 1 (7 deliveries: 1 wide, 6 legal): 0 + 1 + 4 + 2 + 1 + 0 + 1 = 9
 * Over 2 (6 deliveries: 6 legal): 6 + 1 + W(0) + 2 + 4 + 1 = 14 (23/1)
 * Over 3 (7 deliveries: 1 no-ball+1, 6 legal): 2 + 0 + 3 + 1 + 4 + 0 + 1 = 11 (34/1)
 * Over 4 (7 deliveries: 1 wide, 6 legal): 1 + 4 + W(0) + 6 + 0 + 1 + 2 = 14 (48/2)
 * Over 5 (6 legal max; target 59 reached on legal ball 5!): 1 + 4 + 0 + 2 + 4 = 11 (59/2)
 */
export const DEMO_INNINGS_2_SCRIPT: readonly DeliveryEvent[] = [
  // Over 1
  { batterRuns: 0 },
  { batterRuns: 0, extraType: 'WIDE', extraRuns: 1 },
  { batterRuns: 4 },
  { batterRuns: 2 },
  { batterRuns: 1 },
  { batterRuns: 0 },
  { batterRuns: 1 },
  // Over 2
  { batterRuns: 6 },
  { batterRuns: 1 },
  { batterRuns: 0, isWicket: true, wicketType: 'CAUGHT' },
  { batterRuns: 2 },
  { batterRuns: 4 },
  { batterRuns: 1 },
  // Over 3
  { batterRuns: 1, extraType: 'NO_BALL', extraRuns: 1 },
  { batterRuns: 0 },
  { batterRuns: 3 },
  { batterRuns: 1 },
  { batterRuns: 4 },
  { batterRuns: 0 },
  { batterRuns: 1 },
  // Over 4
  { batterRuns: 0, extraType: 'WIDE', extraRuns: 1 },
  { batterRuns: 4 },
  { batterRuns: 0, isWicket: true, wicketType: 'RUN_OUT', dismissedEnd: 'STRIKER' },
  { batterRuns: 6 },
  { batterRuns: 0 },
  { batterRuns: 1 },
  { batterRuns: 2 },
  // Over 5 (reaches target 59 on legal ball 5; extra dot kept as deterministic tail)
  { batterRuns: 1 },
  { batterRuns: 4 },
  { batterRuns: 0 },
  { batterRuns: 2 },
  { batterRuns: 4 },
  { batterRuns: 0 }
];

export function getDemoScriptDelivery(innings: number, scriptPosition: number): DeliveryEvent {
  const script = innings === 1 ? DEMO_INNINGS_1_SCRIPT : DEMO_INNINGS_2_SCRIPT;
  if (scriptPosition < script.length) {
    return script[scriptPosition];
  }
  // Safe deterministic fallback if a script is ever exhausted.
  return { batterRuns: 0 };
}
