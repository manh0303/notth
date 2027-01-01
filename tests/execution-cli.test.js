import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { install, SOURCE } from '../cli/harness.js';

const cli = path.join(SOURCE, 'bin/aih.js');
function invoke(root, ...args) {
  const out = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.ifError(out.error);
  assert.notEqual(out.status, null, out.stdout + out.stderr);
  return out;
}
function report(out, code) {
  assert.equal(out.status, code, out.stdout + out.stderr);
  return JSON.parse(out.stdout);
}
function write(root, file, content) {
  fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
}
function consumer(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notth-execution-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  install(root, SOURCE, { host: 'codex' });
  write(root, '.notth/environment.json', { schema_version: 1, tools: {node:{executable:process.execPath}}, files: {},
    commands: { unit: {tool:'node', args:['--test','order.test.mjs']} }, bug_evidence: null });
  write(root, '.notth/verification-policy.json', { schema_version:1, changes: { quick: {
    acceptance:[{id:'AC-1',description:'Rejected orders do not change the total'}],
    checks:[{id:'unit',required:true,kind:'test',criteria:['AC-1'],cwd:'.',timeout_ms:10000}]
  } } });
  write(root, 'order.mjs', 'export const total = 10;\n');
  write(root, 'order.test.mjs', "import test from 'node:test'; import assert from 'node:assert/strict'; import {total} from './order.mjs'; test('rejected order',()=>assert.equal(total,0));\n");
  return root;
}
test('run verify and gate separate planning, authorization, failure, repair, and fresh completion', t => {
  const root = consumer(t);
  const dry = () => report(invoke(root,'run','verify','--dry-run','--format','json'), 0);
  let plan = dry();
  assert.equal(plan.status, 'NOT_RUN');
  assert.ok(plan.approval_digest);
  assert.notEqual(invoke(root,'gate','quick').status, 0);
  assert.equal(report(invoke(root,'run','verify'), 2).status, 'BLOCKED');
  const failed = report(invoke(root,'run','verify','--approve',plan.approval_digest), 1);
  assert.equal(failed.status,'FAILED');
  assert.equal(failed.completion_allowed,false);
  assert.ok(failed.failed_checks.length);
  assert.notEqual(invoke(root,'gate','quick').status,0);

  write(root, 'order.mjs','export const total = 0;\n');
  plan = dry();
  const passed = report(invoke(root,'run','verify','--approve',plan.approval_digest),0);
  assert.equal(passed.status,'PASSED');
  const gate = report(invoke(root,'gate','quick','--stage','review'),0);
  assert.equal(gate.status,'PASSED');
  assert.equal(gate.completion_allowed,true);
  write(root, 'order.mjs','export const total = 1;\n');
  assert.equal(report(invoke(root,'gate','quick'),1).status,'STALE');
});
test('strict CLI usage rejects an arbitrary executable and never treats dry-run approval as execution', t => {
  const root = consumer(t);
  for (const args of [
    ['run','not-a-verification'], ['run','verify','node','extra'],
    ['run','verify','--dry-run','--approve','a'.repeat(64)], ['run','verify','--dry-run','--dry-run'],
    ['run','verify','--format','xml'], ['update','--approve','a'.repeat(64)], ['gate','quick','--dry-run'],
    ['gate','quick','--stage','bogus'], ['start','--impact','behavior'],
  ]) assert.equal(invoke(root, ...args).status, 2, args.join(' '));
  const human=invoke(root,'run','verify','--dry-run','--format','human');
  assert.equal(human.status,0,human.stdout+human.stderr);
  assert.match(human.stdout,/NOT_RUN/);
  assert.match(human.stdout,/unit/);
  assert.match(human.stdout,/approved|review/i);
});

test('SIGTERM cancels a live verification and preserves a blocked receipt', {skip: process.platform === 'win32', timeout: 30000}, async t => {
  const root = consumer(t);
  // Keep the probe outside the application tree: its appearance must not stale the source.
  const probes = fs.mkdtempSync(path.join(os.tmpdir(), 'notth-signal-probe-'));
  t.after(() => fs.rmSync(probes, { recursive: true, force: true }));
  const entered = path.join(probes, 'test-entered');
  write(root, 'order.test.mjs', `import fs from 'node:fs';import test from 'node:test';test('pending',async()=>{fs.writeFileSync(${JSON.stringify(entered)},'yes');await new Promise(resolve=>setTimeout(resolve,60000));});`);
  const plan = report(invoke(root,'run','verify','--dry-run'),0);
  const proc = spawn(process.execPath, [cli, 'run','verify','--approve',plan.approval_digest], {cwd:root, stdio:['ignore','pipe','pipe']});
  let stdout='', stderr='';
  proc.stdout.on('data',b=>{stdout+=b;}); proc.stderr.on('data',b=>{stderr+=b;});
  const stopped = new Promise((resolve,reject)=>{proc.once('error',reject);proc.once('close',resolve);});
  t.after(()=>{ if(proc.exitCode===null && !proc.signalCode) proc.kill('SIGTERM'); });
  const until=Date.now()+8000;
  while (!fs.existsSync(entered) && Date.now()<until && proc.exitCode===null)
    await new Promise(resolve=>setTimeout(resolve,25));
  assert.ok(fs.existsSync(entered),stderr+stdout);
  proc.kill('SIGTERM');
  assert.equal(await stopped,2,stderr+stdout);
  const result=JSON.parse(stdout);
  assert.equal(result.status,'BLOCKED');
  assert.equal(result.completion_allowed,false);
  assert.equal(report(invoke(root,'gate','quick'),2).status,'BLOCKED');
});
