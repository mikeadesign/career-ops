// mid-filter.mjs scores for minutes, then writes data/pipeline.md. Lines that
// another process changes during scoring must survive that write.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Stands in for the Anthropic SDK: scores job 1 high and the rest low, after
// writing DURING_SCORING to the pipeline the way a scan running alongside would.
const PRELOAD = `
import { registerHooks } from 'node:module';
const sdk = \`
  import { readFileSync, writeFileSync } from 'node:fs';
  export default class {
    messages = { create: async ({ messages }) => {
      if (process.env.DURING_SCORING) writeFileSync('data/pipeline.md', process.env.DURING_SCORING);
      const n = (messages[0].content.match(/^### Job /gm) || []).length;
      const scores = Array.from({ length: n }, (_, i) => ({ id: i + 1, score: i === 0 ? 5 : 1, archetype: null, reason: 'stub' }));
      return { content: [{ type: 'text', text: JSON.stringify({ scores }) }] };
    } };
  }\`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@anthropic-ai/sdk') return { url: 'stub:sdk', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'stub:sdk') return { format: 'module', source: sdk, shortCircuit: true };
    return next(url, context);
  },
});
`;

// registerHooks arrived after the Node floor (22.13), so older versions skip.
const options = { skip: nodeModule.registerHooks ? false : 'needs module.registerHooks' };

const KEEP = '- [ ] local:jds/keep.md | Keep Co | Engineering Manager | Remote';
const DROP = '- [ ] local:jds/drop.md | Drop Co | Data Engineer';
const PARKED = '- [!] https://example.com/parked — JD unavailable';
const ADDED = '- [ ] https://example.com/new | New Co | Director of Engineering';
const DONE = '- [x] #1 | https://example.com/done | Done Co | EM | 4/5';
const doc = (pending, processed = [DONE]) =>
  ['# Pipeline', '', '## Pending', '', ...pending, '', '## Processed', '', ...processed, ''].join('\n');

function run(t, { before, during = '' }) {
  const cwd = mkdtempSync(join(tmpdir(), 'mid-filter-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['data', 'config', 'jds']) mkdirSync(join(cwd, dir));
  writeFileSync(join(cwd, 'data/pipeline.md'), before);
  writeFileSync(join(cwd, 'config/profile.yml'), 'target_roles:\n  archetypes:\n    - name: EM\n      level: senior\n');
  writeFileSync(join(cwd, 'cv.md'), '# CV\n');
  for (const name of ['keep', 'drop']) writeFileSync(join(cwd, `jds/${name}.md`), `About the role: ${'work '.repeat(60)}`);
  const preload = join(cwd, 'preload.mjs');
  writeFileSync(preload, PRELOAD);
  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(preload).href, join(ROOT, 'mid-filter.mjs'), '--no-browser', '--delay-ms', '0'],
    { cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CAREER_OPS_PROFILE: join(cwd, 'config/profile.yml'), CAREER_OPS_SEMANTIC_BACKEND: 'api', ANTHROPIC_API_KEY: 'stub', DURING_SCORING: during } },
  );
  return {
    result,
    text: readFileSync(join(cwd, 'data/pipeline.md'), 'utf8'),
    locked: existsSync(join(cwd, 'data/pipeline.md.lock')),
  };
}

const section = (text, heading) => text.split(/^## /m).find((s) => s.startsWith(heading)) || '';

test('a job added while scoring stays in Pending', options, (t) => {
  const { result, text, locked } = run(t, { before: doc([KEEP, DROP]), during: doc([KEEP, DROP, ADDED]) });
  assert.equal(result.status, 0, result.stderr);
  const pending = section(text, 'Pending');
  assert.ok(pending.includes(ADDED), text);
  assert.ok(pending.includes(KEEP), text);
  assert.ok(!pending.includes('drop.md'), text);
  assert.ok(section(text, 'Filtered').includes('local:jds/drop.md'), text);
  assert.ok(text.includes(DONE), text);
  assert.equal(locked, false, 'the pipeline lock was not released');
});

test('a job processed while scoring is not put back or filed as filtered', options, (t) => {
  const processed = [DONE, '- [x] #2 | local:jds/drop.md | Drop Co | Data Engineer | 2/5'];
  const { result, text } = run(t, { before: doc([KEEP, DROP]), during: doc([KEEP], processed) });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(text, doc([KEEP], processed));
});

test('Pending lines it cannot score are kept', options, (t) => {
  const { result, text } = run(t, { before: doc([KEEP, PARKED, DROP]) });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(section(text, 'Pending').includes(PARKED), text);
});
