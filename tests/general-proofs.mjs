// Opt-in: the normal JS suite does not require the Bend/Lean toolchain.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);
const bend = process.env.BEND || 'bend';
const timeout = Number(process.env.PROOF_TIMEOUT_MS || 900000);
const options = { encoding: 'utf8', stdio: 'pipe', timeout, maxBuffer: 1 << 26 };
const verdict = file => execFileSync(bend, [file, '--verdict'], options).trim();

// Serving.bend and LAWS.bend only state laws; Delivery.bend and PROOF.bend prove them.
// PROOF_JOBS files are checked side by side; each takes about a core.
describe('BendTT', { concurrency: Number(process.env.PROOF_JOBS || 3) }, () => {
  for (const file of [
    'Objective.bend', 'Search.bend', 'Probe.bend', 'Optimize.bend', 'Generate.bend', 'PROOF.bend',
    'Delivery.bend', 'Ceiling.bend', 'tests/search.bend', 'tests/delivery.bend', 'tests/generate.bend'
  ]) {
    test(`verifies ${file}`, async () => {
      assert.equal((await run(bend, [file, '--verdict'], options)).stdout.trim(), 'ALL PROOFS CHECK');
    });
  }
});

for (const [file, location, reason, before, after, expected] of [
  ['tests/delivery.bend', 'delivers', 'different bytes than the proved blueprint', 'Serving.Blueprint{[42]}', 'Serving.Blueprint{[43]}',
    /expected : Serving\.Blueprint\{\[42\]\}\s+- observed : Serving\.Blueprint\{\[43\]\}/],
  ['tests/delivery.bend', 'cost', 'unsubstantiated rejection', 'Inr{no_cost}', 'Inr{p => Unit{}}', /expected : Empty\s+- observed : Unit/],
  ['PROOF.bend', 'Laws.generate', 'an unoptimized seed passed off as the minimum',
    'G.minimize(~R, ~P, ~query, r, area, cost, seed, caps)', '(area, cost, seed, b => d => rival => {==})',
    /expected : .*Nat\.cmp\(area, b\).*Nat\.cmp\(cost, d\).*\s+- observed : True\{\}/],
  ['tests/generate.bend', 'improves', 'a false cost ceiling',
    '(1n, d => p => %Probe.identity', '(0n, d => p => %Probe.identity',
    /expected : score\(1n, Probe\.index\(d, 2n\)\)\s+- observed : score\(1n, Probe\.index\(d, 1n\)\)/]
]) {
  test(`Bend rejects a proof with ${reason}`, () => {
    const fixture = readFileSync(file, 'utf8');
    mkdirSync('build', { recursive: true });
    const dir = mkdtempSync('build/negative-');
    try {
      const bad = dir + '/bad.bend';
      const source = fixture.replaceAll(file.startsWith('tests/') ? 'import ../' : 'import ./', 'import ../../').replace(before, after);
      assert.ok(source.includes(after));
      writeFileSync(bad, source);
      assert.throws(() => verdict(bad), err => {
        const diagnostic = err.stdout + err.stderr;
        assert.ok(diagnostic.includes(`Location: ${location}`), diagnostic);
        assert.match(diagnostic, expected);
        return true;
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
