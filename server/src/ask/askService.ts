import { AppError } from '../utils/errors';
import { buildGroundedAnswer } from './answerBuilder';
import { classifyAskIntent, type IntentClassifierConfig } from './intentClassifier';
import { loadActiveMatchSnapshot, type ActiveMatchSnapshot } from './matchQueries';
import type { AskAnswerResponse, AskIntent } from './types';

export interface AskMatchOptions {
  classifierConfig?: IntentClassifierConfig;
  classifyIntent?: (question: string) => Promise<AskIntent>;
  loadSnapshot?: (matchId: string) => Promise<ActiveMatchSnapshot | null>;
}

/**
 * Grounded Ask the Match flow:
 * 1. Load match and active-cycle persisted ball records (404 if unknown match).
 * 2. Use Gemini strictly to select one allowed intent (never generate SQL or numbers).
 * 3. If Gemini is unavailable or returns invalid output, return 503 (never guess/hallucinate).
 * 4. Compute the exact answer deterministically from persisted PostgreSQL records.
 */
export async function askMatch(
  matchId: string,
  question: string,
  options: AskMatchOptions = {}
): Promise<AskAnswerResponse> {
  const loadSnapshot = options.loadSnapshot ?? loadActiveMatchSnapshot;
  const snapshot = await loadSnapshot(matchId);

  if (!snapshot) {
    throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found`);
  }

  let intent: AskIntent;
  try {
    intent = options.classifyIntent
      ? await options.classifyIntent(question)
      : await classifyAskIntent(question, options.classifierConfig);
  } catch (error) {
    console.warn(
      '[ask] Intent classification unavailable:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    throw new AppError(
      503,
      'ASK_SERVICE_UNAVAILABLE',
      'Ask the Match is temporarily unavailable. Please try again shortly.'
    );
  }

  const answer = buildGroundedAnswer(intent, snapshot);
  return { answer };
}
