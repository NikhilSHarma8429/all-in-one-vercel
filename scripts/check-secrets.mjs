// Blocks commits that contain something shaped like a key.
// Default: scans staged content. --all: scans every tracked file (used in CI).
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const all = process.argv.includes('--all');
const files = (all ? git('ls-files', '-z') : git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'))
  .split('\0').filter(Boolean);

const rules = [
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Google OAuth secret', /GOCSPX-[0-9A-Za-z_-]{20,}/],
  ['GitHub token', /gh[pousr]_[0-9A-Za-z]{36}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Hardcoded secret', /(?:secret|password|token|api_?key)["'\w]*\s*[:=]\s*["'][0-9A-Za-z_\-/+]{20,}["']/i],
  ['Database URL with password', /postgres(?:ql)?:\/\/[^:\s/]+:(?!password@|\$)[^@\s]+@/],
];

const found = [];
for (const file of files) {
  if (/(^|\/)\.env(\..+)?$/.test(file) && !file.endsWith('.env.example')) found.push(`${file}: .env files must not be committed`);
  if (/\.min\.(js|css)$|package-lock\.json$|\.(png|jpe?g|svg|woff2?)$/.test(file)) continue;
  git('show', `:${file}`).split('\n').forEach((line, i) => {
    for (const [name, re] of rules) if (re.test(line)) found.push(`${file}:${i + 1}: ${name}`);
  });
}
if (found.length) {
  console.error('Possible secrets found (values not shown):\n  ' + found.join('\n  '));
  console.error('Move them to server/.env. If this is a false alarm, adjust scripts/check-secrets.mjs.');
  process.exit(1);
}
