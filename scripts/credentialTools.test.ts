import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = (name: string) => fileURLToPath(new URL(name, import.meta.url));

describe('source export', () => {
  it('exports staged regular source and excludes local data and older dumps', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'double-game-export-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd });
    try {
      git('init', '--quiet');
      writeFileSync(join(cwd, '.gitignore'), '*.local.json\ncode.txt\n*.local.md\n');
      writeFileSync(join(cwd, 'app.ts'), 'staged source');
      writeFileSync(join(cwd, 'notes.md'), 'untracked note');
      writeFileSync(join(cwd, 'test-users.local.json'), '{}');
      writeFileSync(join(cwd, 'old.local.md'), 'forced ignored file');
      writeFileSync(join(cwd, 'code.txt'), 'older dump');
      writeFileSync(join(cwd, 'unexpected.json'), '{}');
      git('add', '--', 'app.ts', '.gitignore', 'unexpected.json');
      git('add', '-f', '--', 'old.local.md', 'code.txt');
      const linkBlob = git('hash-object', '-w', '--', 'test-users.local.json').toString().trim();
      git('update-index', '--add', '--cacheinfo', `120000,${linkBlob},link.md`);
      writeFileSync(join(cwd, 'app.ts'), 'unstaged edit');

      execFileSync(process.execPath, [script('export-code-txt.mjs')], { cwd });
      const output = readFileSync(join(cwd, 'code.txt'), 'utf8');
      expect(output).toContain('staged source');
      expect(output).not.toContain('unstaged edit');
      const paths = [...output.matchAll(/████ FILE: (.+) ████/g)].map(match => match[1]);
      expect(paths).toEqual(['.gitignore', 'app.ts']);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

it.skipIf(process.platform !== 'win32')('the push helper commits only reviewed files and rejects tracked ignored files', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'double-game-push-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const run = () => spawnSync('cmd.exe', ['/d', '/c', 'GITHUB_PUSH.bat'], {
    cwd, input: '2\r\n\r\n\r\n', encoding: 'utf8', timeout: 10_000,
  });
  try {
    git('init', '--quiet');
    git('config', 'user.name', 'Local test');
    git('config', 'user.email', 'local@example.invalid');
    git('config', 'commit.gpgSign', 'false');
    copyFileSync(script('../GITHUB_PUSH.bat'), join(cwd, 'GITHUB_PUSH.bat'));
    writeFileSync(join(cwd, '.gitignore'), 'code.txt\n');
    writeFileSync(join(cwd, 'code.txt'), 'local dump');
    writeFileSync(join(cwd, 'reviewed.ts'), 'reviewed source');
    writeFileSync(join(cwd, 'draft.ts'), 'unreviewed source');
    git('add', '.gitignore', 'reviewed.ts');
    git('add', '-f', 'code.txt');
    expect(run().status).toBe(1);
    expect(spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd }).status).not.toBe(0);
    git('rm', '--cached', 'code.txt');
    const result = run();
    // The empty GitHub username ends the manual path before it can configure a remote or push.
    expect(result.status).toBe(1);
    expect(git('ls-tree', '--name-only', 'HEAD').trim().split(/\r?\n/)).toEqual(['.gitignore', 'reviewed.ts']);
    expect(git('remote').trim()).toBe('');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

describe('administrator password commands', () => {
  it.each(['ensure-sole-admin.mjs', 'seed-admin-config.mjs', 'set-admin-password.mjs'])(
    'rejects command-line input before contacting Firebase in %s',
    name => {
      const arg = randomUUID();
      const fromVault = randomUUID();
      const result = spawnSync(process.execPath, [script(name), arg], {
        env: { ...process.env, ADMIN_PASSWORD: fromVault },
        encoding: 'utf8',
      });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('without arguments');
      expect(result.stderr + result.stdout).not.toContain(arg);
      expect(result.stderr + result.stdout).not.toContain(fromVault);
    },
  );

  it('accepts a password from the environment before checking the service account file', () => {
    const fromVault = randomUUID();
    const result = spawnSync(process.execPath, [script('set-admin-password.mjs')], {
      env: {
        ...process.env,
        ADMIN_PASSWORD: fromVault,
        GOOGLE_APPLICATION_CREDENTIALS: join(tmpdir(), randomUUID(), 'missing.json'),
      },
      encoding: 'utf8',
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Missing service account file');
    expect(result.stderr + result.stdout).not.toContain(fromVault);
  });
});

describe('administrator identity in operator scripts', () => {
  function run(command: string, account: 'admin' | 'different', config = 'missing') {
    const fixture = pathToFileURL(script('fixtures/operator-firebase.mjs')).href;
    return spawnSync(process.execPath, ['--import', fixture, script(command)], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ADMIN_PASSWORD: randomUUID(),
        GOOGLE_APPLICATION_CREDENTIALS: script('../package.json'),
        FIXTURE_ACCOUNT: account,
        FIXTURE_CONFIG: config,
      },
    });
  }

  it('rejects a signed-in account with the wrong UID before accessing config', () => {
    const result = run('ensure-sole-admin.mjs', 'different');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('not the configured administrator');
    expect(result.stdout).not.toContain('fixture transaction');
  });

  it('seeds missing configuration once for the configured administrator', () => {
    for (const state of ['missing', 'exists']) {
      const result = run('ensure-sole-admin.mjs', 'admin', state);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('fixture transaction');
      expect(result.stdout.includes('fixture config seeded')).toBe(state === 'missing');
    }
  });

  it('updates only the password on the approved UID after checking its address', () => {
    const mismatch = run('set-admin-password.mjs', 'different');
    expect(mismatch.status).not.toBe(0);
    expect(mismatch.stderr).toContain('different login address');
    expect(mismatch.stdout).not.toContain('fixture update');
    const result = run('set-admin-password.mjs', 'admin');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/^fixture update keys password\r?$/m);
  });
});
