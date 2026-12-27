import { GoogleGenAI, Type } from '@google/genai';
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

async function callGeminiCommentary(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  contents: string;
  timeoutMs: number;
}): Promise<string | undefined> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`Gemini commentary timed out after ${params.timeoutMs}ms`));
    }, params.timeoutMs);
  });

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model: params.model,
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          temperature: 0.4,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              commentary: { type: Type.STRING }
            },
            required: ['commentary']
          }
        }
      }),
      timeoutPromise
    ]);

    return response.text;
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

export async function generateGeminiCommentary(
  facts: CommentaryBallFacts,
  overrides: CommentaryGeneratorConfig = {}
): Promise<string> {
  const env = getEnv();
  const apiKey = overrides.apiKey ?? env.GEMINI_API_KEY;
  const model = overrides.model ?? env.GEMINI_MODEL;
  const timeoutMs = overrides.timeoutMs ?? env.COMMENTARY_TIMEOUT_MS;

  const contents = JSON.stringify({ delivery: facts });

  let rawText: string | undefined;
  if (overrides.generateContent) {
    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      rawText = await Promise.race([
        overrides.generateContent({
          model,
          systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
          contents,
          timeoutMs
        }),
        new Promise<never>((_resolve, reject) => {
          timeoutHandle = setTimeout(() => {
            reject(new Error(`LLM commentary timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  } else {
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }
    rawText = await callGeminiCommentary({
      apiKey,
      model,
      systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
      contents,
      timeoutMs
    });
  }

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
