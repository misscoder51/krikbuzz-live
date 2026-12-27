import type { LlmModerationDecision, ModerationCategory } from './types';

interface FallbackRule {
  category: ModerationCategory;
  reasonCode: string;
  patterns: readonly RegExp[];
}

/**
 * Coarse deterministic safety net used ONLY when the configured LLM provider is
 * unavailable (missing key, timeout, quota/network error, invalid structured output).
 *
 * Designed to block obvious severe abuse/threats/harassment while avoiding false positives
 * on ordinary competitive cricket banter (e.g., "destroy that bowling", "crushed that six").
 *
 * Limitation: Keyword/pattern matching cannot understand subtle sarcasm, obfuscation,
 * coded slurs, or context-dependent harassment the way an LLM moderator can.
 */
const FALLBACK_RULES: readonly FallbackRule[] = [
  {
    category: 'THREAT',
    reasonCode: 'VIOLENT_THREAT',
    patterns: [
      /\bi\s*(?:will|'ll|am going to|gonna)\s+(?:kill|murder|stab|shoot|beat|hurt)\s+(?:you|u|him|her|them)\b/i,
      /\b(?:kill\s+yourself|kys|go\s+die)\b/i,
      /\b(?:hope\s+you\s+die|wish\s+you\s+were\s+dead)\b/i
    ]
  },
  {
    category: 'HATE_SPEECH',
    reasonCode: 'DISCRIMINATORY_SLUR',
    patterns: [
      /\b(?:nigger|nigga|faggot|kike|chink|paki)\b/i
    ]
  },
  {
    category: 'SEXUAL_HARASSMENT',
    reasonCode: 'SEXUAL_HARASSMENT',
    patterns: [
      /\b(?:rape\s+you|rapist|send\s+nudes|slut|whore)\b/i
    ]
  },
  {
    category: 'PERSONAL_ABUSE',
    reasonCode: 'SEVERE_PERSONAL_ABUSE',
    patterns: [
      /\b(?:motherfucker|fucker|bastard|asshole|cunt|retard|retarded)\b/i,
      /\byou(?:'re|\s+are)\s+(?:an?\s+)?(?:idiot|moron|loser|scum|trash|pathetic)\b/i,
      /\bshut\s+up\s+(?:you\s+)?(?:idiot|moron|fool|loser)\b/i
    ]
  }
];

function normalizeForMatching(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function runFallbackModeration(text: string): LlmModerationDecision {
  const normalized = normalizeForMatching(text);

  for (const rule of FALLBACK_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(normalized))) {
      return {
        allowed: false,
        category: rule.category,
        reasonCode: rule.reasonCode
      };
    }
  }

  return {
    allowed: true,
    category: null,
    reasonCode: null
  };
}
