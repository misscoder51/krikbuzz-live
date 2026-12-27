import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { getEnv } from '../config/env';

const JWT_ALGORITHM = 'HS256' as const;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AccessTokenPayload extends JwtPayload {
  sub: string;
  role: Role;
}

function resolveExpiresIn(raw: string): SignOptions['expiresIn'] {
  // jsonwebtoken treats all-digit strings as milliseconds; convert to number so "3600" means 3600 seconds.
  if (/^\d+$/.test(raw)) {
    return Number(raw);
  }
  return raw as SignOptions['expiresIn'];
}

export function signAccessToken(userId: string, role: Role): string {
  const env = getEnv();
  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    expiresIn: resolveExpiresIn(env.JWT_EXPIRES_IN)
  };

  return jwt.sign({ sub: userId, role }, env.JWT_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    algorithms: [JWT_ALGORITHM]
  });

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    !UUID_REGEX.test(decoded.sub) ||
    (decoded.role !== Role.FAN && decoded.role !== Role.ADMIN)
  ) {
    throw new jwt.JsonWebTokenError('Malformed access token payload');
  }

  return decoded as AccessTokenPayload;
}
