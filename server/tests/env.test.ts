import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';

const VALID_BASE: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  PORT: '4000',
  DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_live?schema=public',
  JWT_SECRET: 'a-strong-random-test-secret-with-more-than-32-chars',
  JWT_EXPIRES_IN: '24h',
  BCRYPT_SALT_ROUNDS: '10',
  CLIENT_ORIGIN: 'http://localhost:5173'
};

describe('Environment validation', () => {
  it('accepts a valid environment configuration', () => {
    const config = parseEnv(VALID_BASE);
    expect(config.PORT).toBe(4000);
    expect(config.BCRYPT_SALT_ROUNDS).toBe(10);
    expect(config.JWT_EXPIRES_IN).toBe('24h');
    expect(config.LLM_PROVIDER).toBe('gemini');
    expect(config.GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
  });

  it('rejects missing or invalid DATABASE_URL', () => {
    expect(() => parseEnv({ ...VALID_BASE, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({ ...VALID_BASE, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /PostgreSQL/
    );
  });

  it('rejects missing or short JWT_SECRET', () => {
    expect(() => parseEnv({ ...VALID_BASE, JWT_SECRET: '' })).toThrow(/JWT_SECRET/);
    expect(() => parseEnv({ ...VALID_BASE, JWT_SECRET: 'too-short' })).toThrow(/32 characters/);
  });

  it('rejects the .env.example placeholder JWT_SECRET in production', () => {
    expect(() =>
      parseEnv({
        ...VALID_BASE,
        NODE_ENV: 'production',
        JWT_SECRET: 'replace-with-a-cryptographically-random-secret-at-least-32-chars'
      })
    ).toThrow(/placeholder/);
  });

  it('rejects invalid JWT_EXPIRES_IN and out-of-range BCRYPT_SALT_ROUNDS', () => {
    expect(() => parseEnv({ ...VALID_BASE, JWT_EXPIRES_IN: 'forever' })).toThrow(/JWT_EXPIRES_IN/);
    expect(() => parseEnv({ ...VALID_BASE, BCRYPT_SALT_ROUNDS: '2' })).toThrow(
      /BCRYPT_SALT_ROUNDS/
    );
    expect(() => parseEnv({ ...VALID_BASE, BCRYPT_SALT_ROUNDS: '20' })).toThrow(
      /BCRYPT_SALT_ROUNDS/
    );
  });
});
