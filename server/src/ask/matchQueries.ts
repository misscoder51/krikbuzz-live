import { getPrisma } from '../config/prisma';
import { DEMO_MATCH_CONFIG, DEMO_MATCH_ID } from '../cricket/demoConfig';
import type { MatchConfig, MatchStatus, StoredBallRecord } from '../cricket/types';

export interface ActiveMatchSnapshot {
  config: MatchConfig;
  match: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversPerInnings: number;
    totalInnings: number;
    cycleId: number;
    currentInnings: number;
    currentOver: number;
    legalBallsInOver: number;
    currentStriker: string;
    currentNonStriker: string;
    currentBowler: string;
    status: MatchStatus;
  };
  cycleBalls: StoredBallRecord[];
}

export async function loadActiveMatchSnapshot(
  matchId: string
): Promise<ActiveMatchSnapshot | null> {
  const prisma = getPrisma();

  const match = await prisma.match.findUnique({
    where: { id: matchId }
  });

  if (!match) {
    return null;
  }

  const rows = await prisma.ball.findMany({
    where: {
      matchId,
      cycleId: match.cycleId
    },
    orderBy: { seq: 'asc' }
  });

  const config: MatchConfig =
    match.id === DEMO_MATCH_ID
      ? DEMO_MATCH_CONFIG
      : {
          id: match.id,
          title: match.title,
          oversPerInnings: match.oversPerInnings,
          totalInnings: match.totalInnings,
          teamA: { name: match.teamA, battingOrder: [], bowlers: [] },
          teamB: { name: match.teamB, battingOrder: [], bowlers: [] }
        };

  return {
    config,
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      oversPerInnings: match.oversPerInnings,
      totalInnings: match.totalInnings,
      cycleId: match.cycleId,
      currentInnings: match.currentInnings,
      currentOver: match.currentOver,
      legalBallsInOver: match.legalBallsInOver,
      currentStriker: match.currentStriker,
      currentNonStriker: match.currentNonStriker,
      currentBowler: match.currentBowler,
      status: match.status
    },
    cycleBalls: rows.map((row) => ({ ...row }))
  };
}
