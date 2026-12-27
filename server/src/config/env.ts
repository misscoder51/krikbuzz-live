import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load root .env first (for npm workspace runs), then allow server/.env to override if present.
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_PLACEHOLDER_SECRET =
  'replace-with-a-cryptographically-random-secret-at-least-32-chars';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string()
      .trim()
      .min(1, 'DATABASE_URL is required')
      .refine(
        (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
        'DATABASE_URL must be a valid PostgreSQL connection string'
      ),
    JWT_SECRET: z
      .string()
      .min(32, 'JWT_SECRET must be at least 32 characters long'),
    JWT_EXPIRES_IN: z
      .string()
      .trim()
      .regex(
        /^\d+(ms|s|m|h|d)?$/,
        'JWT_EXPIRES_IN must be a valid duration such as "24h", "7d", or "3600"'
      )
      .default('24h'),
    BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
    CLIENT_ORIGIN: z.string().trim().min(1).default('http://localhost:5173'),
    ADMIN_EMAIL: z.string().trim().optional(),
    ADMIN_PASSWORD: z.string().optional(),
    ADMIN_NAME: z.string().trim().optional(),
    LLM_PROVIDER: z.enum(['gemini']).default('gemini'),
    GEMINI_API_KEY: z.string().trim().optional(),
    GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
    GEMINI_APP_RPM_CAP: z.coerce.number().int().min(1).max(1000).default(8),
    GEMINI_APP_DAILY_CAP: z.coerce.number().int().min(1).max(100000).default(300),
    COMMENTARY_GEMINI_RPM_CAP: z.coerce.number().int().min(0).max(1000).default(2),
    COMMENTARY_GEMINI_DAILY_CAP: z.coerce.number().int().min(0).max(100000).default(100),
    MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
    COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(6000),
    COMMENTARY_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(30000).default(2500),
    COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(2),
    COMMENTARY_STALE_LEASE_MS: z.coerce.number().int().min(5000).max(300000).default(30000),
    ASK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(6000)
  })
  .superRefine((data, ctx) => {
    if (
      data.NODE_ENV === 'production' &&
      data.JWT_SECRET === DEFAULT_PLACEHOLDER_SECRET
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET must not use the .env.example placeholder in production'
      });
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): EnvConfig {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}

export function getEnv(): EnvConfig {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
