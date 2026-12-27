import { spawnSync } from 'child_process';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('Admin seed guard', () => {
  it('skips creating an admin when ADMIN_EMAIL and ADMIN_PASSWORD are not set', () => {
    const serverDir = path.resolve(__dirname, '..');
    const tsxBin = path.resolve(__dirname, '../../node_modules/.bin/tsx');
    const command = process.platform === 'win32' ? `${tsxBin}.cmd` : tsxBin;

    const result = spawnSync(command, ['prisma/seed.ts'], {
      cwd: serverDir,
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test?schema=public',
        ADMIN_EMAIL: '',
        ADMIN_PASSWORD: ''
      },
      encoding: 'utf8',
      shell: process.platform === 'win32'
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Skipping admin bootstrap');
  });
});
