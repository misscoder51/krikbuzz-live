import 'dotenv/config';
import path from 'path';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';
import { PrismaClient, Role } from '@prisma/client';

// Load root .env when running via npm workspace scripts so shared configuration works.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const prisma = new PrismaClient();

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function parseSaltRounds(raw: string | undefined): number {
  const parsed = raw ? Number(raw) : 10;
  if (!Number.isInteger(parsed) || parsed < 4 || parsed > 15) {
    throw new Error('BCRYPT_SALT_ROUNDS must be an integer between 4 and 15.');
  }
  return parsed;
}

async function seedAdmin(): Promise<void> {
  const rawEmail = process.env.ADMIN_EMAIL?.trim();
  const rawPassword = process.env.ADMIN_PASSWORD;
  const rawName = process.env.ADMIN_NAME?.trim() || 'Krikbuzz Admin';

  // Refuse to create an administrator unless credentials are explicitly supplied.
  if (!rawEmail || !rawPassword) {
    console.log(
      '[seed] Skipping admin bootstrap: ADMIN_EMAIL and ADMIN_PASSWORD must both be explicitly configured.'
    );
    return;
  }

  if (rawPassword.length < 8) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters long.');
  }

  const email = normalizeEmail(rawEmail);
  const saltRounds = parseSaltRounds(process.env.BCRYPT_SALT_ROUNDS);

  const existingUser = await prisma.user.findUnique({
    where: { email }
  });

  if (existingUser) {
    // Keep the seed idempotent: do not silently reset an existing password or create duplicates.
    if (existingUser.role === Role.ADMIN) {
      console.log(`[seed] Admin account already exists for ${email}. No changes made.`);
      return;
    }

    throw new Error(
      `Cannot bootstrap admin for ${email}: a non-ADMIN account already exists with this email.`
    );
  }

  const passwordHash = await bcrypt.hash(rawPassword, saltRounds);

  const created = await prisma.user.create({
    data: {
      email,
      name: rawName,
      passwordHash,
      role: Role.ADMIN
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true
    }
  });

  console.log(`[seed] Created admin account for ${created.email} (id: ${created.id}).`);
}

seedAdmin()
  .catch((error) => {
    console.error('[seed] Failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
