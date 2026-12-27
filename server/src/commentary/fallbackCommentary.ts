import type { CommentaryBallFacts } from './types';

function assertValidFacts(facts: CommentaryBallFacts): void {
  if (!facts.striker.trim() || !facts.bowler.trim()) {
    throw new Error('Commentary ball facts require non-empty striker and bowler names');
  }
  if (
    !Number.isInteger(facts.batterRuns) ||
    facts.batterRuns < 0 ||
    !Number.isInteger(facts.extraRuns) ||
    facts.extraRuns < 0 ||
    !Number.isInteger(facts.totalRuns) ||
    facts.totalRuns < 0
  ) {
    throw new Error('Commentary ball facts contain invalid run counts');
  }
}

/**
 * Generates concise, factually accurate template commentary exclusively from
 * persisted ball facts. Never fabricates fielding events, stats, or bowler
 * credit on run-outs.
 */
export function generateFallbackCommentary(facts: CommentaryBallFacts): string {
  assertValidFacts(facts);

  const striker = facts.striker.trim();
  const bowler = facts.bowler.trim();
  const dismissed = facts.dismissedBatter?.trim() || striker;

  if (facts.isWicket) {
    if (facts.wicketType === 'RUN_OUT') {
      const runNote =
        facts.totalRuns > 0
          ? ` ${facts.totalRuns} run${facts.totalRuns === 1 ? '' : 's'} added before the dismissal.`
          : '';
      return `Wicket! ${dismissed} is run out.${runNote}`;
    }
    if (facts.wicketType === 'BOWLED') {
      return `Wicket! ${bowler} bowls ${dismissed}.`;
    }
    if (facts.wicketType === 'LBW') {
      return `Wicket! ${dismissed} is out lbw to ${bowler}.`;
    }
    if (facts.wicketType === 'CAUGHT') {
      return `Wicket! ${dismissed} is caught off ${bowler}.`;
    }
    return `Wicket! ${dismissed} is dismissed.`;
  }

  if (facts.extraType === 'WIDE') {
    const extraLabel =
      facts.extraRuns === 1 ? 'One extra run.' : `${facts.extraRuns} extra runs.`;
    return `Wide delivery from ${bowler}. ${extraLabel}`;
  }

  if (facts.extraType === 'NO_BALL') {
    if (facts.batterRuns === 4) {
      return `No-ball from ${bowler}! ${striker} hits it for four, ${facts.totalRuns} total runs.`;
    }
    if (facts.batterRuns === 6) {
      return `No-ball from ${bowler}! ${striker} clears the boundary for six, ${facts.totalRuns} total runs.`;
    }
    if (facts.batterRuns > 0) {
      const batterWord = facts.batterRuns === 1 ? 'run' : 'runs';
      return `No-ball from ${bowler}. ${striker} takes ${facts.batterRuns} ${batterWord}, ${facts.totalRuns} total runs.`;
    }
    const extraLabel =
      facts.extraRuns === 1
        ? 'An extra run goes to the batting side.'
        : `${facts.extraRuns} extra runs go to the batting side.`;
    return `No-ball called. ${extraLabel}`;
  }

  if (facts.batterRuns === 0 && facts.extraRuns === 0) {
    return `A dot ball from ${bowler} to ${striker}.`;
  }
  if (facts.batterRuns === 1) {
    return `${striker} takes a single off ${bowler}.`;
  }
  if (facts.batterRuns === 2) {
    return `${striker} pushes it for two runs off ${bowler}.`;
  }
  if (facts.batterRuns === 3) {
    return `${striker} runs three off ${bowler}.`;
  }
  if (facts.batterRuns === 4) {
    return `${striker} finds the boundary for four!`;
  }
  if (facts.batterRuns === 6) {
    return `That's six! ${striker} clears the boundary.`;
  }

  return `${striker} adds ${facts.totalRuns} run${facts.totalRuns === 1 ? '' : 's'} off ${bowler}.`;
}
