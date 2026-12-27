import { LEGAL_BALLS_PER_OVER } from '../cricket/engine';
import { buildMatchScorecard } from '../cricket/scorecard';
import type { ActiveMatchSnapshot } from './matchQueries';
import type { AskIntent } from './types';

const INSUFFICIENT_DATA_ANSWER = "I don't have enough recorded match data to answer that yet.";

const UNSUPPORTED_ANSWER =
  'I can only answer questions about the current match score, top scorer, current batters, current bowler, top wicket taker, last over, run rate, target, required run rate, partnership, fours, sixes, and wickets.';

/**
 * Pure deterministic handler for every allowed Ask the Match intent.
 * Computes 100% of numerical statistics directly from persisted database records
 * using the existing scorecard service — zero LLM-generated numbers or SQL.
 */
export function buildGroundedAnswer(
  intent: AskIntent,
  snapshot: ActiveMatchSnapshot
): string {
  if (intent === 'NONE') {
    return UNSUPPORTED_ANSWER;
  }

  const { config, match, cycleBalls } = snapshot;

  const scorecard = buildMatchScorecard(
    config,
    {
      matchId: match.id,
      cycleId: match.cycleId,
      status: match.status,
      currentInnings: match.currentInnings,
      currentStriker: match.currentStriker,
      currentNonStriker: match.currentNonStriker,
      currentBowler: match.currentBowler
    },
    cycleBalls
  );

  const ordered = [...cycleBalls].sort((a, b) => a.seq - b.seq);
  const currentInningsBalls = ordered.filter((b) => b.innings === scorecard.currentInnings);

  switch (intent) {
    case 'SCORE': {
      return `${scorecard.battingTeam} are ${scorecard.totalRuns}/${scorecard.wickets} in ${scorecard.overs} overs (Innings ${scorecard.currentInnings}).`;
    }

    case 'CURRENT_BATTER': {
      return `${match.currentStriker} is on strike with ${match.currentNonStriker} at the non-striker's end.`;
    }

    case 'CURRENT_BOWLER': {
      return `${match.currentBowler} is currently bowling for ${scorecard.bowlingTeam}.`;
    }

    case 'RUN_RATE': {
      if (scorecard.legalBalls === 0) {
        return INSUFFICIENT_DATA_ANSWER;
      }
      return `The current run rate for ${scorecard.battingTeam} is ${scorecard.runRate.toFixed(2)} (${scorecard.totalRuns} runs in ${scorecard.overs} overs).`;
    }

    case 'TARGET': {
      if (scorecard.target === null) {
        return `The target is not available yet because Innings 1 is still in progress (${scorecard.battingTeam} are ${scorecard.totalRuns}/${scorecard.wickets}).`;
      }
      return `The target for ${scorecard.battingTeam} is ${scorecard.target} runs.`;
    }

    case 'REQUIRED_RUN_RATE': {
      if (scorecard.target === null || scorecard.runsRequired === null || scorecard.ballsRemaining === null) {
        return 'Required run rate is not available yet because the chase has not begun.';
      }
      if (scorecard.runsRequired <= 0) {
        return `The chase is complete — ${scorecard.battingTeam} have already reached the target of ${scorecard.target}.`;
      }
      if (scorecard.ballsRemaining <= 0) {
        return `No legal balls remain. ${scorecard.battingTeam} finished ${scorecard.runsRequired} run${scorecard.runsRequired === 1 ? '' : 's'} short of the target ${scorecard.target}.`;
      }
      return `${scorecard.battingTeam} need ${scorecard.runsRequired} run${scorecard.runsRequired === 1 ? '' : 's'} from ${scorecard.ballsRemaining} ball${scorecard.ballsRemaining === 1 ? '' : 's'} at a required run rate of ${scorecard.requiredRunRate?.toFixed(2)}.`;
    }

    case 'TOP_SCORER': {
      if (ordered.length === 0) {
        return INSUFFICIENT_DATA_ANSWER;
      }
      const batterRuns = new Map<string, number>();
      for (const ball of ordered) {
        batterRuns.set(ball.striker, (batterRuns.get(ball.striker) ?? 0) + ball.batterRuns);
      }
      const maxRuns = Math.max(...Array.from(batterRuns.values()));
      if (maxRuns <= 0) {
        return 'No batter has scored a run yet in this cycle.';
      }
      const leaders = Array.from(batterRuns.entries())
        .filter(([, runs]) => runs === maxRuns)
        .map(([name]) => name)
        .sort();
      if (leaders.length === 1) {
        return `${leaders[0]} is the top scorer with ${maxRuns} run${maxRuns === 1 ? '' : 's'}.`;
      }
      return `${leaders.join(' and ')} are tied as top scorers with ${maxRuns} run${maxRuns === 1 ? '' : 's'} each.`;
    }

    case 'TOP_WICKET_TAKER': {
      if (ordered.length === 0) {
        return INSUFFICIENT_DATA_ANSWER;
      }
      // Run-outs are NEVER credited to bowlers.
      const bowlerWickets = new Map<string, number>();
      for (const ball of ordered) {
        if (ball.isWicket && ball.wicketType !== 'RUN_OUT') {
          bowlerWickets.set(ball.bowler, (bowlerWickets.get(ball.bowler) ?? 0) + 1);
        }
      }
      if (bowlerWickets.size === 0) {
        return 'No bowler has taken a wicket yet in this cycle.';
      }
      const maxWickets = Math.max(...Array.from(bowlerWickets.values()));
      const leaders = Array.from(bowlerWickets.entries())
        .filter(([, w]) => w === maxWickets)
        .map(([name]) => name)
        .sort();
      if (leaders.length === 1) {
        return `${leaders[0]} is the top wicket taker with ${maxWickets} wicket${maxWickets === 1 ? '' : 's'}.`;
      }
      return `${leaders.join(' and ')} are tied for most wickets with ${maxWickets} wicket${maxWickets === 1 ? '' : 's'} each.`;
    }

    case 'LAST_OVER': {
      if (currentInningsBalls.length === 0) {
        return INSUFFICIENT_DATA_ANSWER;
      }
      const latestOverNumber = Math.max(...currentInningsBalls.map((b) => b.overNumber));
      const overBalls = currentInningsBalls.filter((b) => b.overNumber === latestOverNumber);
      const runs = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const wickets = overBalls.filter((b) => b.isWicket).length;
      const legalBalls = overBalls.filter((b) => b.isLegal).length;
      const statusText = legalBalls >= LEGAL_BALLS_PER_OVER ? 'complete' : `in progress (${legalBalls}/${LEGAL_BALLS_PER_OVER} legal balls)`;
      return `Over ${latestOverNumber} (Innings ${scorecard.currentInnings}, ${statusText}) produced ${runs} run${runs === 1 ? '' : 's'} and ${wickets} wicket${wickets === 1 ? '' : 's'}.`;
    }

    case 'PARTNERSHIP': {
      if (currentInningsBalls.length === 0) {
        return INSUFFICIENT_DATA_ANSWER;
      }
      let lastWicketIdx = -1;
      for (let i = currentInningsBalls.length - 1; i >= 0; i -= 1) {
        if (currentInningsBalls[i].isWicket) {
          lastWicketIdx = i;
          break;
        }
      }
      const partnershipBalls = currentInningsBalls.slice(lastWicketIdx + 1);
      const runs = partnershipBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const legalBalls = partnershipBalls.filter((b) => b.isLegal).length;
      return `The current partnership between ${match.currentStriker} and ${match.currentNonStriker} is ${runs} run${runs === 1 ? '' : 's'} from ${legalBalls} legal ball${legalBalls === 1 ? '' : 's'}.`;
    }

    case 'FOURS': {
      const totalFours = ordered.filter((b) => b.batterRuns === 4).length;
      const inningsFours = currentInningsBalls.filter((b) => b.batterRuns === 4).length;
      return `There have been ${totalFours} four${totalFours === 1 ? '' : 's'} hit in this match cycle (${inningsFours} in Innings ${scorecard.currentInnings}).`;
    }

    case 'SIXES': {
      const totalSixes = ordered.filter((b) => b.batterRuns === 6).length;
      const inningsSixes = currentInningsBalls.filter((b) => b.batterRuns === 6).length;
      return `There have been ${totalSixes} six${totalSixes === 1 ? '' : 'es'} hit in this match cycle (${inningsSixes} in Innings ${scorecard.currentInnings}).`;
    }

    case 'WICKETS': {
      const totalWickets = ordered.filter((b) => b.isWicket).length;
      return `${scorecard.wickets} wicket${scorecard.wickets === 1 ? '' : 's'} have fallen in Innings ${scorecard.currentInnings} (${totalWickets} total in this match cycle).`;
    }
  }
}
