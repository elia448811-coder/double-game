import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trimEnd();
const out = join(root, 'code.txt');
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

// Export staged source blobs. Local edits, untracked files and symlink targets are outside the snapshot.
const ignored = new Set(git('ls-files', '--cached', '--ignored', '--exclude-standard', '-z').split('\0'));
const entries = git('ls-files', '--stage', '-z').split('\0').filter(Boolean);
const sourceExtensions = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css', '.html', '.rules',
  '.toml', '.yml', '.yaml', '.md', '.txt', '.bat', '.ps1',
]);
const configFiles = new Set([
  '.gitignore', '.nvmrc', '.oxlintrc.json', '.firebaserc', 'firebase.json', 'firebase.rules-test.json',
  'firestore.indexes.json', 'lighthouserc.json', 'package.json', 'package-lock.json',
  'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'vercel.json',
  'scripts/meet100-texts.json', 'scripts/question-art-prompts.json', 'scripts/questions-texts.json',
  'shared/admin-identity.json', 'src/data/hosted-images.json',
]);
const parts = [];
for (const entry of entries) {
  const match = /^100(?:644|755) ([a-f0-9]+) 0\t([^\p{Cc}]+)$/u.exec(entry);
  if (!match) continue;
  const [, blob, path] = match;
  const name = basename(path).toLowerCase();
  if (ignored.has(path) || name === 'code.txt' || name.startsWith('.env')) continue;
  if (!configFiles.has(path) && !sourceExtensions.has(extname(name))) continue;
  const content = git('cat-file', 'blob', blob).replaceAll('\r\n', '\n');
  parts.push(`\n████ FILE: ${path} ████\n${'-'.repeat(72)}\n${content}`);
}

const header = `ספין זוגי / Couple Spin — ייצוא קוד\nקבצים: ${parts.length}\n${'='.repeat(72)}`;
const temp = join(root, `.code-export-${randomUUID()}.tmp`);
writeFileSync(temp, [header, ...parts].join('\n'), { flag: 'wx', mode: 0o600 });
try {
  renameSync(temp, out);
} finally {
  rmSync(temp, { force: true });
}
console.log(`Wrote ${out} (${parts.length} files)`);
