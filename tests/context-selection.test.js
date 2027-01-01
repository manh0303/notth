import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { install, SOURCE, check } from '../cli/harness.js';
import { compactStart } from '../cli/start.js';
import { renderResult } from '../cli/presentation.js';

function consumer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notth-depth-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  install(root, SOURCE, { host: 'codex' });
  return root;
}
const select = (root, impact) => compactStart(root, 'codex', impact).context_selection;

test('QUICK selects a bounded mandatory entry set without loading all workflows or creating a change', t => {
  const root = consumer(t);
  assert.equal(compactStart(root, 'codex').context_selection, undefined); // backwards compatible
  const result = compactStart(root, 'codex', 'compatible');
  const s = result.context_selection;
  assert.equal(s.depth, 'QUICK');
  assert.ok(!s.paths.some(p => p.includes('/skills/') || p.includes('/workflows/')));
  for (const p of ['AGENTS.md', '.notth/core/policies/security.md', '.notth/core/policies/permissions.md',
    '.notth/core/rules/foundations.md', '.notth/core/rules/project-conventions.md', '.notth/local.md', '.notth/decisions.json'])
    assert.ok(s.paths.includes(p), p);
  assert.equal(s.selected_bytes, s.paths.reduce((n, p) => n + fs.readFileSync(path.join(root, p)).length, 0));
  assert.match(renderResult('start', result), /QUICK/);
  assert.equal(fs.existsSync(path.join(root, 'openspec/changes')), false);
  assert.equal(fs.existsSync(path.join(root, '.notth/start.json')), false);
  assert.equal(check(root).status, 'ok');
});

test('impact—not diff length—selects context; sensitive scope wins over compatible scope', t => {
  const root = consumer(t);
  assert.equal(select(root, 'behavior').depth, 'STANDARD');
  for (const impact of ['architecture', 'migration', 'authorization', 'cross-system']) {
    const s = select(root, 'compatible,' + impact);
    assert.equal(s.depth, 'FULL');
    assert.ok(s.paths.includes('.notth/core/workflows/spec-to-code.md'));
    if (impact === 'authorization') assert.ok(s.paths.includes('.notth/core/agents/security-reviewer.md'));
  }
  for (const impact of ['', 'compatible,,migration', 'compatible,compatible', 'not-a-depth', '../secret'])
    assert.throws(() => select(root, impact), /impact/);
});

test('reusing selected guidance requires matching bytes, including user-authored AGENTS outside managed block', t => {
  const root = consumer(t), initial = select(root, 'compatible');
  assert.match(initial.guidance_digest, /^[a-f0-9]{64}$/);
  assert.equal(initial.guidance_digest, select(root, 'compatible').guidance_digest);
  fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nTeam: use the documented API.\n');
  const edited = select(root, 'compatible');
  assert.notEqual(edited.guidance_digest, initial.guidance_digest);
  fs.appendFileSync(path.join(root, '.notth/local.md'), '\nA project fact with a private-value marker.\n');
  const local = select(root, 'compatible');
  assert.notEqual(local.guidance_digest, edited.guidance_digest);
  assert.ok(!JSON.stringify(local).includes('private-value'));
});

test('an oversized unmanaged instruction has no reusable digest and stays in the required read set', t => {
  const root = consumer(t);
  fs.appendFileSync(path.join(root, 'AGENTS.md'), 'x'.repeat(1024 * 1024));
  const s = select(root, 'compatible');
  assert.ok(s.paths.includes('AGENTS.md'));
  assert.ok(s.selected_bytes > 1024 * 1024);
  assert.equal(s.guidance_digest, null);
});

test('installed entry accepts an optional impact route in compact and chat modes only', t => {
  const root = consumer(t), bin = path.join(SOURCE, 'bin/aih.js');
  const run = flags => spawnSync(process.execPath, [bin, 'start', ...flags], { cwd: root, encoding: 'utf8', timeout: 15000 });
  for (const [mode, impact, depth] of [['--compact','compatible','QUICK'], ['--chat','behavior,authorization','FULL']]) {
    const r = run([mode, '--impact', impact]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).context_selection.depth, depth);
  }
  assert.notEqual(run(['--impact', 'behavior']).status, 0);
  assert.equal(fs.existsSync(path.join(root, '.notth/start.json')), false);
});
