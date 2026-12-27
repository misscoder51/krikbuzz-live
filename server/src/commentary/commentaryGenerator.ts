import { Type } from '@google/genai';
import { getGeminiCoordinator } from '../ai/geminiCoordinator';
import { getEnv } from '../config/env';
import { llmCommentarySchema, type CommentaryBallFacts } from './types';

const COMMENTARY_SYSTEM_INSTRUCTION = `You are a concise, energetic live cricket commentator.
Write EXACTLY ONE short, natural cricket commentary sentence describing ONLY the single delivery facts supplied as JSON.

STRICT GROUNDING RULES:
- Use ONLY the facts provided in the JSON object.
- NEVER invent player statistics, cumulative team score, previous balls, match situation, tournament records, player emotions, or unrecorded fielding events.
- If wicketType is "RUN_OUT", do NOT credit the bowler with taking the wicket.
- If extraType is "WIDE" or "NO_BALL", clearly reflect it was an extra delivery and keep batterRuns distinct from extraRuns.
- Do NOT use emojis, markdown, or multiple paragraphs.
- Keep the line concise (ideally under 140 characters).`;

const COMMENTARY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    commentary: { type: Type.STRING }
  },
  required: ['commentary']
};

export interface CommentaryGeneratorConfig {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  generateContent?: (params: {
    model: string;
    systemInstruction: string;
    contents: string;
    timeoutMs: number;
  }) => Promise<string | undefined>;
}

export async function generateGeminiCommentary(
  facts: CommentaryBallFacts,
  overrides: CommentaryGeneratorConfig = {}
): Promise<string> {
  const env = getEnv();
  const model = overrides.model ?? env.GEMINI_MODEL;
  const timeoutMs = overrides.timeoutMs ?? env.COMMENTARY_TIMEOUT_MS;
  const contents = JSON.stringify({ delivery: facts });

  const rawText = await getGeminiCoordinator().execute({
    feature: 'commentary',
    apiKey: overrides.apiKey,
    model,
    timeoutMs,
    systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
    contents,
    temperature: 0.4,
    responseSchema: COMMENTARY_RESPONSE_SCHEMA,
    generateContent: overrides.generateContent
  });

  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Commentary provider returned an empty response');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Commentary provider returned invalid JSON');
  }

  const validated = llmCommentarySchema.safeParse(parsed);
  if (!validated.success) {
    throw new Error('Commentary provider returned schema-invalid output');
  }

  return validated.data.commentary;
}
