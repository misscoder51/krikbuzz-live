import bcrypt from 'bcrypt';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';
import { getEnv } from '../config/env';
import { getPrisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import { normalizeEmail } from '../utils/email';
import { signAccessToken } from '../utils/jwt';

// Public signup intentionally omits `role` so callers can never self-assign ADMIN.
export const signupSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long')
    .max(128, 'Password must be at most 128 characters long'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(100, 'Name must be at most 100 characters long')
});

export const loginSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address').max(254),
  password: z.string().min(1, 'Password is required').max(128)
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

const GENERIC_AUTH_FAILURE = 'Invalid email or password';

function toPublicUser(user: { id: string; email: string; name: string; role: Role }): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role
  };
}

export async function signup(input: SignupInput): Promise<AuthResponse> {
  const prisma = getPrisma();
  const env = getEnv();
  const email = normalizeEmail(input.email);

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true }
  });

  if (existing) {
    throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);

  try {
    const user = await prisma.user.create({
      data: {
        email,
        name: input.name,
        passwordHash,
        // Hardcode FAN role regardless of request payload as defense-in-depth.
        role: Role.FAN
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true
      }
    });

    const token = signAccessToken(user.id, user.role);
    return {
      token,
      user: toPublicUser(user)
    };
  } catch (error) {
    // Handle concurrent duplicate signups cleanly even if the pre-check raced.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
    }
    throw error;
  }
}

export async function login(input: LoginInput): Promise<AuthResponse> {
  const prisma = getPrisma();
  const email = normalizeEmail(input.email);

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      passwordHash: true
    }
  });

  if (!user) {
    throw new AppError(401, 'INVALID_CREDENTIALS', GENERIC_AUTH_FAILURE);
  }

  const passwordMatches = await bcrypt.compare(input.password, user.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', GENERIC_AUTH_FAILURE);
  }

  const token = signAccessToken(user.id, user.role);
  return {
    token,
    user: toPublicUser(user)
  };
}
