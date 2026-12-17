// A LinkedIn find must survive the scanner's write step. scan.mjs drops a
// `local:` offer with no `_remote_url`, and it does so without an error.
//
// Run:  node --test tests/linkedin-offer-saved.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toOffer } from '../providers/linkedin.mjs';
import { appendToPipeline, appendToScanHistory } from '../scan.mjs';

const POSTING = 'https://www.linkedin.com/jobs/view/1234567890/';
const JD = 'jds/example-engineering-manager-0123456789.md';
const historyPolicy = { recheckAfterDays: null };

test('a LinkedIn find is written to the pipeline and the scan history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'linkedin-offer-'));
  try {
    const pipelinePath = join(dir, 'pipeline.md');
    const historyPath = join(dir, 'scan-history.tsv');
    const offer = { ...toOffer({ title: 'Engineering Manager', company: 'Example', location: 'Remote', url: POSTING }, JD), source: 'linkedin-api' };

    assert.equal(await appendToPipeline([offer], { pipelinePath, scanHistoryPath: historyPath, historyPolicy }), 1);
    assert.equal(await appendToScanHistory([offer], '2026-12-17', 'added', { historyPath, historyPolicy }), 1);
    assert.ok(readFileSync(pipelinePath, 'utf8').includes(`- [ ] local:${JD} | Example | Engineering Manager`));
    const [header, row] = readFileSync(historyPath, 'utf8').split('\n').map((line) => line.split('\t'));
    assert.equal(row[header.indexOf('url')], POSTING);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a missing location stays marked as unverified', () => {
  assert.equal(toOffer({ title: 'Engineering Manager', url: POSTING }, JD).location, 'UNVERIFIED');
});
