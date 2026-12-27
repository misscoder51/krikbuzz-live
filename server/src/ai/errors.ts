export type GeminiErrorCategory =
  | 'RATE_LIMIT_RPM'
  | 'RATE_LIMIT_RPD'
  | 'PROVIDER_UNAVAILABLE'
  | 'AUTH_ERROR'
  | 'TIMEOUT'
  | 'BUDGET_EXHAUSTED'
  | 'COOLDOWN_ACTIVE'
  | 'MISSING_API_KEY'
  | 'INVALID_OUTPUT';

export class GeminiCoordinatorError extends Error {
  public readonly category: GeminiErrorCategory;
  public readonly retryDelayMs: number | null;
  public readonly httpStatus: number | null;

  constructor(
    category: GeminiErrorCategory,
    message: string,
    options: { retryDelayMs?: number | null; httpStatus?: number | null } = {}
  ) {
    super(message);
    this.name = 'GeminiCoordinatorError';
    this.category = category;
    this.retryDelayMs = options.retryDelayMs ?? null;
    this.httpStatus = options.httpStatus ?? null;
    Object.setPrototypeOf(this, GeminiCoordinatorError.prototype);
  }
}

export interface ClassifiedGeminiError {
  category: GeminiErrorCategory;
  httpStatus: number | null;
  retryDelayMs: number | null;
}

function parseDurationMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d+(?:\.\d+)?)s$/i);
  if (!match) {
    return null;
  }
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.min(Math.round(seconds * 1000), 60 * 60 * 1000);
}

/**
 * Extracts structured Google RPC RetryInfo / QuotaFailure hints from raw SDK errors
 * without ever exposing API keys, headers, or user prompts.
 */
function extractProviderErrorPayload(error: unknown): {
  status: number | null;
  combinedText: string;
  retryDelayMs: number | null;
} {
  let status: number | null = null;
  let retryDelayMs: number | null = null;
  const textParts: string[] = [];

  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (typeof record.status === 'number' && Number.isInteger(record.status)) {
      status = record.status;
    } else if (typeof record.code === 'number' && Number.isInteger(record.code)) {
      status = record.code;
    }
    if (typeof record.message === 'string') {
      textParts.push(record.message);
    }
    if (typeof record.statusText === 'string') {
      textParts.push(record.statusText);
    }
    // Check nested JSON inside SDK error.message (Google GenAI embeds JSON bodies there).
    if (typeof record.message === 'string') {
      const jsonStart = record.message.indexOf('{');
      if (jsonStart !== -1) {
        try {
          const parsed = JSON.parse(record.message.slice(jsonStart)) as {
            error?: {
              code?: number;
              status?: string;
              message?: string;
              details?: Array<Record<string, unknown>>;
            };
          };
          if (status === null && typeof parsed.error?.code === 'number') {
            status = parsed.error.code;
          }
          if (typeof parsed.error?.status === 'string') {
            textParts.push(parsed.error.status);
          }
          if (typeof parsed.error?.message === 'string') {
            textParts.push(parsed.error.message);
          }
          for (const detail of parsed.error?.details ?? []) {
            if (typeof detail.retryDelay === 'string') {
              const ms = parseDurationMs(detail.retryDelay);
              if (ms !== null) {
                retryDelayMs = ms;
              }
            }
            if (Array.isArray(detail.violations)) {
              for (const v of detail.violations) {
                if (v && typeof v === 'object') {
                  const vr = v as Record<string, unknown>;
                  if (typeof vr.quotaId === 'string') textParts.push(vr.quotaId);
                  if (typeof vr.quotaMetric === 'string') textParts.push(vr.quotaMetric);
                }
              }
            }
          }
        } catch {
          // Non-JSON tail in error message — keep raw message analysis only.
        }
      }
    }
  } else if (typeof error === 'string') {
    textParts.push(error);
  }

  const combinedText = textParts.join(' ');
  if (retryDelayMs === null) {
    const retryMatch = combinedText.match(/retry\s+in\s+(\d+(?:\.\d+)?)s/i);
    if (retryMatch) {
      retryDelayMs = parseDurationMs(`${retryMatch[1]}s`);
    }
  }

  return { status, combinedText, retryDelayMs };
}

/**
 * Classifies a provider error into a safe structured category.
 * Explicitly prevents misclassifying 429 / RESOURCE_EXHAUSTED quota errors as AUTH_ERROR.
 */
export function classifyGeminiError(error: unknown): ClassifiedGeminiError {
  if (error instanceof GeminiCoordinatorError) {
    return {
      category: error.category,
      httpStatus: error.httpStatus,
      retryDelayMs: error.retryDelayMs
    };
  }

  const { status, combinedText, retryDelayMs } = extractProviderErrorPayload(error);
  const lower = combinedText.toLowerCase();

  if (lower.includes('timed out') || lower.includes('timeout')) {
    return { category: 'TIMEOUT', httpStatus: status, retryDelayMs: null };
  }

  if (lower.includes('not configured') || lower.includes('missing api key')) {
    return { category: 'MISSING_API_KEY', httpStatus: status, retryDelayMs: null };
  }

  // Check rate-limit / quota exhaustion FIRST so it is never misclassified as AUTH_ERROR.
  const isQuotaError =
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests') ||
    lower.includes('quota exceeded') ||
    lower.includes('rate limit') ||
    lower.includes('perday') ||
    lower.includes('perminute');

  if (isQuotaError) {
    const isDaily =
      lower.includes('perday') ||
      lower.includes('per day') ||
      lower.includes('daily') ||
      lower.includes('rpd');

    if (isDaily) {
      return {
        category: 'RATE_LIMIT_RPD',
        httpStatus: status ?? 429,
        retryDelayMs
      };
    }

    return {
      category: 'RATE_LIMIT_RPM',
      httpStatus: status ?? 429,
      retryDelayMs
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated')
  ) {
    return { category: 'AUTH_ERROR', httpStatus: status, retryDelayMs: null };
  }

  if (
    lower.includes('invalid json') ||
    lower.includes('schema-invalid') ||
    lower.includes('empty response') ||
    lower.includes('unsupported or malformed intent')
  ) {
    return { category: 'INVALID_OUTPUT', httpStatus: status, retryDelayMs: null };
  }

  return {
    category: 'PROVIDER_UNAVAILABLE',
    httpStatus: status,
    retryDelayMs: null
  };
}
