// triage-pending.mjs archives the previous batch files by renaming them.
// Windows can refuse a rename for a moment (EPERM), which must not stop the run.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const PRELOAD = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const rename = fs.renameSync;
let refused = false;
fs.renameSync = (from, to) => {
  if (!refused) { refused = true; throw Object.assign(new Error('EPERM: busy'), { code: 'EPERM' }); }
  return rename(from, to);
};
syncBuiltinESMExports();
`;

test('a briefly locked batch file is archived on retry', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'triage-pending-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['data', 'batch']) mkdirSync(join(cwd, dir));
  writeFileSync(
    join(cwd, 'data/pipeline.md'),
    '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/a | Anthropic | Director of Engineering, Agentic LLM Platform | Remote\n\n## Processed\n',
  );
  writeFileSync(join(cwd, 'batch/batch-input.tsv'), 'old input\n');
  const preload = join(cwd, 'preload.mjs');
  writeFileSync(preload, PRELOAD);
  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(preload).href, join(ROOT, 'triage-pending.mjs'), '--tiers', '3'],
    { cwd, encoding: 'utf8', timeout: 60_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  const archived = readdirSync(join(cwd, 'batch')).filter((f) => f.endsWith('.bak'));
  assert.equal(archived.length, 1, result.stdout);
  assert.equal(readFileSync(join(cwd, 'batch', archived[0]), 'utf8'), 'old input\n');
  assert.match(readFileSync(join(cwd, 'batch/batch-input.tsv'), 'utf8'), /example\.com\/a/);
});
