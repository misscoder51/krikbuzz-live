import { z } from 'zod';

export type ModerationCategory =
  | 'HARASSMENT'
  | 'HATE_SPEECH'
  | 'THREAT'
  | 'SEXUAL_HARASSMENT'
  | 'SLUR'
  | 'PERSONAL_ABUSE';

export const MODERATION_CATEGORIES: readonly ModerationCategory[] = [
  'HARASSMENT',
  'HATE_SPEECH',
  'THREAT',
  'SEXUAL_HARASSMENT',
  'SLUR',
  'PERSONAL_ABUSE'
] as const;

export const llmModerationDecisionSchema = z.object({
  allowed: z.boolean(),
  category: z
    .enum([
      'HARASSMENT',
      'HATE_SPEECH',
      'THREAT',
      'SEXUAL_HARASSMENT',
      'SLUR',
      'PERSONAL_ABUSE'
    ])
    .nullable(),
  reasonCode: z.string().trim().min(1).max(64).nullable()
});

export type LlmModerationDecision = z.infer<typeof llmModerationDecisionSchema>;

export interface ModerationOutcome {
  allowed: boolean;
  status: 'APPROVED' | 'REJECTED' | 'UNAVAILABLE';
  category: ModerationCategory | null;
  reasonCode: string | null;
  provider: 'gemini' | 'fallback';
}
