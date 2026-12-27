import type { CommentaryBallFacts } from './types';

export interface CommentaryEligibilityContext {
  innings: number;
  overNumber: number;
  deliveryNumber: number;
  legalBallNumber: number | null;
}

/**
 * Selects only clearly notable deliveries for Gemini commentary so ordinary balls
 * (dots, singles, doubles, triples, regular wides/no-balls) always use instant,
 * factually grounded TEMPLATE commentary without spending free-tier quota.
 */
export function isNotableDeliveryForGemini(
  facts: CommentaryBallFacts,
  context: CommentaryEligibilityContext
): boolean {
  if (facts.isWicket) {
    return true;
  }
  if (facts.batterRuns === 4 || facts.batterRuns === 6) {
    return true;
  }
  // End-of-over milestone (6th legal delivery of the over)
  if (context.legalBallNumber === 6) {
    return true;
  }
  // Innings transition (opening delivery of Innings 2)
  if (context.innings === 2 && context.overNumber === 1 && context.deliveryNumber === 1) {
    return true;
  }
  return false;
}
