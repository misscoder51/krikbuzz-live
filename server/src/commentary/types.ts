import { z } from 'zod';
import type { ExtraType, WicketType } from '../cricket/types';

export type CommentaryStatusLabel = 'PENDING' | 'PROCESSING' | 'GENERATED' | 'FALLBACK';
export type CommentarySourceLabel = 'GEMINI' | 'TEMPLATE';

export const MAX_COMMENTARY_LENGTH = 240;

export interface CommentaryBallFacts {
  striker: string;
  nonStriker: string;
  bowler: string;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  overNumber: number;
  deliveryNumber: number;
}

export const llmCommentarySchema = z
  .object({
    commentary: z
      .string()
      .trim()
      .min(1, 'Commentary must not be empty')
      .max(MAX_COMMENTARY_LENGTH, `Commentary must be at most ${MAX_COMMENTARY_LENGTH} characters`)
      .refine(
        (value) => !/\r?\n\s*\r?\n/.test(value),
        'Commentary must be a single concise line'
      )
      .transform((value) => value.replace(/\s+/g, ' ').trim())
  })
  .strict();

export interface CommentaryView {
  ballId: string;
  ballSeq: number;
  matchId: string;
  text: string;
  status: 'GENERATED' | 'FALLBACK';
  generationSource: CommentarySourceLabel;
  generatedAt: string | null;
}

export interface CommentaryHistoryResponse {
  commentaries: Array<{
    ballId: string;
    ballSeq: number;
    text: string;
    status: 'GENERATED' | 'FALLBACK';
  }>;
  hasMore: boolean;
}
