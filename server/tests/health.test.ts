import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';

describe('Health endpoint and production static serving', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: 'test-jwt-secret-that-is-well-over-thirty-two-characters-long',
      JWT_EXPIRES_IN: '1h',
      BCRYPT_SALT_ROUNDS: '4',
      CLIENT_ORIGIN: 'http://localhost:5173'
    };
    resetEnvCache();
  });

  afterEach(() => {
    process.env = originalEnv;
    resetEnvCache();
  });

  it('GET /api/health returns exactly { status: "ok" } without authentication', async () => {
    const app = createApp();
    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(Object.keys(response.body)).toEqual(['status']);
  });

  it('returns structured 404 JSON for unknown /api routes', async () => {
    const app = createApp();
    const response = await request(app).get('/api/unknown-endpoint');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found: GET /api/unknown-endpoint'
      }
    });
  });

  it('serves built frontend index.html for non-API routes when clientDistPath exists', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-dist-'));
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><body><div id="root">Krikbuzz Test</div></body></html>',
      'utf8'
    );

    try {
      const app = createApp({ clientDistPath: tmpDir });
      const spaResponse = await request(app).get('/some/client/route');
      expect(spaResponse.status).toBe(200);
      expect(spaResponse.text).toContain('Krikbuzz Test');

      const healthResponse = await request(app).get('/api/health');
      expect(healthResponse.status).toBe(200);
      expect(healthResponse.body).toEqual({ status: 'ok' });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
