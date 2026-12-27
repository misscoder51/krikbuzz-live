import { z } from 'zod';

export const ASK_INTENTS = [
  'SCORE',
  'TOP_SCORER',
  'CURRENT_BATTER',
  'CURRENT_BOWLER',
  'TOP_WICKET_TAKER',
  'LAST_OVER',
  'RUN_RATE',
  'TARGET',
  'REQUIRED_RUN_RATE',
  'PARTNERSHIP',
  'FOURS',
  'SIXES',
  'WICKETS',
  'NONE'
] as const;

export type AskIntent = (typeof ASK_INTENTS)[number];

export const MAX_ASK_QUESTION_LENGTH = 300;

export const askQuestionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Question cannot be empty')
    .max(
      MAX_ASK_QUESTION_LENGTH,
      `Question must be at most ${MAX_ASK_QUESTION_LENGTH} characters`
    )
});

export type AskQuestionInput = z.infer<typeof askQuestionSchema>;

export const llmIntentSchema = z
  .object({
    intent: z.enum(ASK_INTENTS)
  })
  .strict();

export interface AskAnswerResponse {
  answer: string;
}
