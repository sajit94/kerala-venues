// Helpers for the ingest scripts: run SQL against the D1 database through Wrangler.
// Scripts run on your computer (not in the Worker), so they can take as long as needed.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DB = process.env.D1_NAME || 'kerala-venues';
// Pass --local to write to the local dev database instead of production.
export const TARGET = process.argv.includes('--local') ? '--local' : '--remote';

const wrangler = (args, opts = {}) =>
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--no-install', 'wrangler', ...args], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', ...opts,
  });

// Escape a value as an SQL literal.
export const sql = (v) => (v === null || v === undefined ? 'NULL'
  : typeof v === 'number' ? String(v)
  : "'" + String(v).replace(/'/g, "''") + "'");

// Read rows (returns an array of objects).
export function query(statement) {
  const out = wrangler(['d1', 'execute', DB, TARGET, '--json', '--command', statement], { stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(out)[0].results || [];
}

// Run many statements in chunks, so each file stays a comfortable size.
export function execute(statements, chunkSize = 1000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-'));
  let done = 0;
  for (let i = 0; i < statements.length; i += chunkSize) {
    const file = path.join(dir, `chunk-${i}.sql`);
    fs.writeFileSync(file, statements.slice(i, i + chunkSize).join('\n') + '\n');
    wrangler(['d1', 'execute', DB, TARGET, '--file', file], { stdio: 'inherit' });
    done += Math.min(chunkSize, statements.length - i);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return done;
}
