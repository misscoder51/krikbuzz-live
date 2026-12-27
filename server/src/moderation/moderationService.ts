import { getEnv } from '../config/env';
import { runFallbackModeration } from './fallbackModerator';
import { runLlmModeration, type LlmModeratorConfig } from './llmModerator';
import type { ModerationOutcome } from './types';

export interface ModerateChatOptions {
  llmConfig?: LlmModeratorConfig;
  llmModerator?: (text: string, config?: LlmModeratorConfig) => Promise<{
    allowed: boolean;
    category: ModerationOutcome['category'];
    reasonCode: string | null;
  }>;
}

/**
 * Coordinates Gemini structured moderation with a strict fail-closed fallback policy:
 * - If LLM approves -> APPROVED (persisted & broadcast).
 * - If LLM rejects -> REJECTED (HTTP 422; never persisted or broadcast).
 * - If LLM is unavailable (missing key, timeout, provider error, invalid output):
 *     - Run deterministic pattern check for obvious severe abuse -> REJECTED (HTTP 422).
 *     - Otherwise -> UNAVAILABLE (HTTP 503; never persisted, never broadcast, never labeled APPROVED/FALLBACK_APPROVED).
 *
 * Never logs API keys, secrets, or raw user payloads.
 */
export async function moderateChatMessage(
  text: string,
  options: ModerateChatOptions = {}
): Promise<ModerationOutcome> {
  const env = getEnv();
  const hasInjectedLlm = Boolean(options.llmModerator || options.llmConfig?.generateContent);
  const hasApiKey = Boolean(options.llmConfig?.apiKey ?? env.GEMINI_API_KEY);

  if (hasInjectedLlm || hasApiKey) {
    try {
      const decision = options.llmModerator
        ? await options.llmModerator(text, options.llmConfig)
        : await runLlmModeration(text, options.llmConfig);

      if (!decision.allowed) {
        return {
          allowed: false,
          status: 'REJECTED',
          category: decision.category,
          reasonCode: decision.reasonCode ?? 'MODERATION_POLICY_VIOLATION',
          provider: 'gemini'
        };
      }

      return {
        allowed: true,
        status: 'APPROVED',
        category: null,
        reasonCode: null,
        provider: 'gemini'
      };
    } catch (error) {
      // Log concise failure reason without exposing keys, tokens, or raw user payloads.
      console.warn(
        '[moderation] LLM moderation unavailable, applying fail-closed fallback:',
        error instanceof Error ? error.message : 'Unknown error'
      );
    }
  }

  const fallback = runFallbackModeration(text);
  if (!fallback.allowed) {
    return {
      allowed: false,
      status: 'REJECTED',
      category: fallback.category,
      reasonCode: fallback.reasonCode ?? 'FALLBACK_BLOCKED',
      provider: 'fallback'
    };
  }

  // Fail closed: absence of a regex match does NOT prove a message is safe.
  return {
    allowed: false,
    status: 'UNAVAILABLE',
    category: null,
    reasonCode: 'MODERATION_UNAVAILABLE',
    provider: 'fallback'
  };
}
