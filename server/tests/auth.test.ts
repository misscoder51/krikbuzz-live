import crypto from 'crypto';
import bcrypt from 'bcrypt';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { resetEnvCache } from '../src/config/env';
import { requireAuth, requireRole } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';

interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  updatedAt: Date;
}

const usersByEmail = new Map<string, StoredUser>();
const usersById = new Map<string, StoredUser>();

function selectFields<T extends Record<string, boolean> | undefined>(
  user: StoredUser,
  select?: T
): Partial<StoredUser> {
  if (!select) {
    return { ...user };
  }
  const picked: Partial<StoredUser> = {};
  for (const key of Object.keys(select) as Array<keyof StoredUser>) {
    if (select[key]) {
      Object.assign(picked, { [key]: user[key] });
    }
  }
  return picked;
}

// Mock only the Prisma data layer so bcrypt, JWT, Zod validation, Express routing,
// and authorization middleware all execute with their real implementations.
vi.mock('../src/config/prisma', () => ({
  getPrisma: () => ({
    user: {
      findUnique: async ({
        where,
        select
      }: {
        where: { id?: string; email?: string };
        select?: Record<string, boolean>;
      }) => {
        const user = where.email
          ? usersByEmail.get(where.email)
          : where.id
            ? usersById.get(where.id)
            : undefined;
        return user ? selectFields(user, select) : null;
      },
      create: async ({
        data,
        select
      }: {
        data: { email: string; name: string; passwordHash: string; role: Role };
        select?: Record<string, boolean>;
      }) => {
        const now = new Date();
        const user: StoredUser = {
          id: crypto.randomUUID(),
          email: data.email,
          name: data.name,
          passwordHash: data.passwordHash,
          role: data.role,
          createdAt: now,
          updatedAt: now
        };
        usersByEmail.set(user.email, user);
        usersById.set(user.id, user);
        return selectFields(user, select);
      }
    }
  }),
  disconnectPrisma: async () => undefined
}));

const TEST_JWT_SECRET = 'test-jwt-secret-that-is-well-over-thirty-two-characters-long';

function createMiddlewareTestApp() {
  const app = express();
  app.use(express.json());
  app.get('/protected', requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });
  app.post('/admin-only', requireAuth, requireRole(Role.ADMIN), (req, res) => {
    res.status(200).json({ ok: true, role: req.user?.role });
  });
  app.use(errorHandler);
  return app;
}

describe('Authentication API and RBAC middleware', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    usersByEmail.clear();
    usersById.clear();
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
      JWT_SECRET: TEST_JWT_SECRET,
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

  describe('POST /api/auth/signup', () => {
    it('registers a valid FAN user, hashes the password, normalizes email, and omits passwordHash', async () => {
      const app = createApp();
      const response = await request(app).post('/api/auth/signup').send({
        email: '  Fan@Example.COM ',
        password: 'SecurePassword123',
        name: 'Cricket Fan'
      });

      expect(response.status).toBe(201);
      expect(typeof response.body.token).toBe('string');
      expect(response.body.user).toEqual({
        id: expect.any(String),
        email: 'fan@example.com',
        name: 'Cricket Fan',
        role: 'FAN'
      });
      expect(response.body.user.passwordHash).toBeUndefined();

      const stored = usersByEmail.get('fan@example.com');
      expect(stored).toBeDefined();
      expect(stored!.passwordHash).not.toBe('SecurePassword123');
      expect(await bcrypt.compare('SecurePassword123', stored!.passwordHash)).toBe(true);
    });

    it('rejects duplicate registration regardless of email casing', async () => {
      const app = createApp();
      const first = await request(app).post('/api/auth/signup').send({
        email: 'fan@example.com',
        password: 'SecurePassword123',
        name: 'First Fan'
      });
      expect(first.status).toBe(201);

      const second = await request(app).post('/api/auth/signup').send({
        email: 'FAN@example.com',
        password: 'AnotherPassword123',
        name: 'Second Fan'
      });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
    });

    it('rejects invalid email and missing required fields', async () => {
      const app = createApp();

      const badEmail = await request(app).post('/api/auth/signup').send({
        email: 'not-an-email',
        password: 'SecurePassword123',
        name: 'Cricket Fan'
      });
      expect(badEmail.status).toBe(400);
      expect(badEmail.body.error.code).toBe('VALIDATION_ERROR');

      const missingFields = await request(app).post('/api/auth/signup').send({
        email: 'fan@example.com'
      });
      expect(missingFields.status).toBe(400);
      expect(missingFields.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('prevents supplying role: ADMIN from creating an administrator', async () => {
      const app = createApp();
      const response = await request(app).post('/api/auth/signup').send({
        email: 'attacker@example.com',
        password: 'SecurePassword123',
        name: 'Sneaky User',
        role: 'ADMIN'
      });

      expect(response.status).toBe(201);
      expect(response.body.user.role).toBe('FAN');
      expect(usersByEmail.get('attacker@example.com')?.role).toBe(Role.FAN);
    });
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      const app = createApp();
      await request(app).post('/api/auth/signup').send({
        email: 'fan@example.com',
        password: 'SecurePassword123',
        name: 'Cricket Fan'
      });
    });

    it('authenticates valid credentials with HTTP 200, valid JWT, and no passwordHash', async () => {
      const app = createApp();
      const response = await request(app).post('/api/auth/login').send({
        email: 'FAN@Example.com',
        password: 'SecurePassword123'
      });

      expect(response.status).toBe(200);
      expect(response.body.user).toEqual({
        id: expect.any(String),
        email: 'fan@example.com',
        name: 'Cricket Fan',
        role: 'FAN'
      });
      expect(response.body.user.passwordHash).toBeUndefined();

      const decoded = jwt.verify(response.body.token, TEST_JWT_SECRET) as jwt.JwtPayload;
      expect(decoded.sub).toBe(response.body.user.id);
      expect(decoded.role).toBe('FAN');
      expect(typeof decoded.exp).toBe('number');
    });

    it('returns the same generic error for wrong password and unknown email', async () => {
      const app = createApp();

      const wrongPassword = await request(app).post('/api/auth/login').send({
        email: 'fan@example.com',
        password: 'WrongPassword123'
      });
      const unknownEmail = await request(app).post('/api/auth/login').send({
        email: 'missing@example.com',
        password: 'SecurePassword123'
      });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body.error.message).toBe('Invalid email or password');
      expect(unknownEmail.body.error.message).toBe('Invalid email or password');
    });

    it('returns 400 for malformed JSON request bodies', async () => {
      const app = createApp();
      const response = await request(app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{bad json');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_JSON');
    });
  });

  describe('requireAuth and requireRole middleware', () => {
    it('rejects missing bearer token, invalid token, and expired token', async () => {
      const app = createMiddlewareTestApp();

      const missing = await request(app).get('/protected');
      expect(missing.status).toBe(401);
      expect(missing.body.error.code).toBe('UNAUTHORIZED');

      const invalid = await request(app)
        .get('/protected')
        .set('Authorization', 'Bearer not-a-valid-jwt');
      expect(invalid.status).toBe(401);
      expect(invalid.body.error.code).toBe('INVALID_TOKEN');

      const expiredToken = jwt.sign(
        { sub: crypto.randomUUID(), role: Role.FAN },
        TEST_JWT_SECRET,
        { expiresIn: -10 }
      );
      const expired = await request(app)
        .get('/protected')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects FAN users and permits ADMIN users on ADMIN-only routes', async () => {
      const authApp = createApp();
      const middlewareApp = createMiddlewareTestApp();

      const fanSignup = await request(authApp).post('/api/auth/signup').send({
        email: 'fan@example.com',
        password: 'SecurePassword123',
        name: 'Regular Fan'
      });

      const fanAttempt = await request(middlewareApp)
        .post('/admin-only')
        .set('Authorization', `Bearer ${fanSignup.body.token}`);
      expect(fanAttempt.status).toBe(403);
      expect(fanAttempt.body.error.code).toBe('FORBIDDEN');

      // Promote directly in persistent storage to simulate an env-seeded admin account.
      const adminRecord: StoredUser = {
        id: crypto.randomUUID(),
        email: 'admin@example.com',
        name: 'Krikbuzz Admin',
        passwordHash: await bcrypt.hash('AdminPassword123', 4),
        role: Role.ADMIN,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      usersByEmail.set(adminRecord.email, adminRecord);
      usersById.set(adminRecord.id, adminRecord);

      const adminLogin = await request(authApp).post('/api/auth/login').send({
        email: 'admin@example.com',
        password: 'AdminPassword123'
      });

      const adminAttempt = await request(middlewareApp)
        .post('/admin-only')
        .set('Authorization', `Bearer ${adminLogin.body.token}`);
      expect(adminAttempt.status).toBe(200);
      expect(adminAttempt.body).toEqual({ ok: true, role: 'ADMIN' });
    });

    it('enforces the persistent server-side role even if the JWT contains a stale ADMIN claim', async () => {
      const middlewareApp = createMiddlewareTestApp();

      const userId = crypto.randomUUID();
      const user: StoredUser = {
        id: userId,
        email: 'demoted@example.com',
        name: 'Demoted User',
        passwordHash: await bcrypt.hash('SomePassword123', 4),
        role: Role.FAN,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      usersByEmail.set(user.email, user);
      usersById.set(user.id, user);

      const staleAdminToken = jwt.sign({ sub: userId, role: Role.ADMIN }, TEST_JWT_SECRET, {
        expiresIn: '1h'
      });

      const response = await request(middlewareApp)
        .post('/admin-only')
        .set('Authorization', `Bearer ${staleAdminToken}`);

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    });

    it('rejects a valid JWT when the user record no longer exists in the database', async () => {
      const middlewareApp = createMiddlewareTestApp();
      const deletedUserToken = jwt.sign(
        { sub: crypto.randomUUID(), role: Role.ADMIN },
        TEST_JWT_SECRET,
        { expiresIn: '1h' }
      );

      const response = await request(middlewareApp)
        .get('/protected')
        .set('Authorization', `Bearer ${deletedUserToken}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHORIZED');
    });

    it('interprets all-digit JWT_EXPIRES_IN values as seconds rather than milliseconds', async () => {
      process.env.JWT_EXPIRES_IN = '3600';
      resetEnvCache();

      const authApp = createApp();
      const signupRes = await request(authApp).post('/api/auth/signup').send({
        email: 'seconds@example.com',
        password: 'SecurePassword123',
        name: 'Duration Test'
      });

      const decoded = jwt.verify(signupRes.body.token, TEST_JWT_SECRET) as jwt.JwtPayload;
      expect(decoded.exp! - decoded.iat!).toBe(3600);
    });

    it('rejects a signed JWT whose sub claim is not a valid UUID', async () => {
      const middlewareApp = createMiddlewareTestApp();
      const badSubToken = jwt.sign({ sub: 'not-a-uuid', role: Role.FAN }, TEST_JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: '1h'
      });

      const response = await request(middlewareApp)
        .get('/protected')
        .set('Authorization', `Bearer ${badSubToken}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_TOKEN');
    });

    it('rejects a token signed with a different algorithm/secret', async () => {
      const middlewareApp = createMiddlewareTestApp();
      const wrongAlgoToken = jwt.sign(
        { sub: crypto.randomUUID(), role: Role.ADMIN },
        TEST_JWT_SECRET,
        { algorithm: 'HS384', expiresIn: '1h' }
      );

      const response = await request(middlewareApp)
        .get('/protected')
        .set('Authorization', `Bearer ${wrongAlgoToken}`);

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_TOKEN');
    });
  });
});
