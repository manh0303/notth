import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { install, newChange, SOURCE, digest } from '../cli/harness.js';
import { compactionPlan } from '../core/runtime/session.js';
import { readLatestRun } from '../core/runtime/run-state.js';

const h = 'a'.repeat(64), id = 'demo', time = '2027-01-01T00:00:00Z';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'notth-execution-recovery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function receipt(root, n, status, extra = {}) {
  const run_id = String(n).padStart(8, '0');
  const base = path.join(root,'.notth','runs',id);
  fs.mkdirSync(base, { recursive: true });
  const row = { schema_version: 1, change_id: id, run_id, source_before: h, plan_digest: h, approval_digest:h };
  fs.writeFileSync(path.join(base,run_id+'-started.json'), JSON.stringify({ ...row, started_at: time }));
  if (status) fs.writeFileSync(path.join(base,run_id+'-result.json'), JSON.stringify({ ...row,
    source_after: h, status, finished_at: time, checks: [{id:'unit',status}], ...extra }));
  return '.notth/runs/demo/'+run_id+(status ? '-result.json' : '-started.json');
}
test('new interrupted run supersedes a prior pass and its record is never replaced or repaired by reading', t => {
  const root = fixture(t);
  assert.equal(readLatestRun(root,id), null);
  const first = receipt(root,1,'PASSED'), second = receipt(root,2,null);
  assert.deepEqual([readLatestRun(root,id).status,readLatestRun(root,id).report_path], ['BLOCKED',second]);
  assert.equal(fs.existsSync(path.join(root,first)), true);
});
test('a mismatched receipt fails closed rather than falling back to an older pass', t => {
  const root = fixture(t);
  receipt(root,1,'PASSED'); receipt(root,2,'PASSED',{change_id:'other'});
  assert.throws(() => readLatestRun(root,id), /Invalid verification/);
  receipt(root,3,'PASSED',{approval_digest:'b'.repeat(64)});
  assert.throws(() => readLatestRun(root,id), /Invalid verification/);
});
test('capsule includes only historical verification reference and cannot replay a pass as current', t => {
  const root = fixture(t); install(root,SOURCE); newChange(root,id);
  const location = receipt(root,1,'FAILED',{raw_output:'sensitive-output-must-not-be-in-memory'});
  const capsule = compactionPlan(root,id).capsule;
  assert.equal(capsule.execution?.report_path,location);
  assert.equal(capsule.execution.recorded_status,'FAILED');
  assert.equal(capsule.execution.freshness,'UNCHECKED');
  assert.equal(JSON.stringify(capsule).includes('sensitive-output-must-not-be-in-memory'),false);
});

import { spawnSync } from 'node:child_process';

function cli(root,...args) {
  const p = spawnSync(process.execPath,[path.join(SOURCE,'bin/aih.js'),...args,'--target',root], { encoding: 'utf8', timeout: 15000 });
  const data = JSON.parse(p.stdout || p.stderr);
  return { exit: p.status, data };
}
function config(root) {
  const write = (loc, value) => fs.writeFileSync(path.join(root,loc), JSON.stringify(value));
  write('.notth/environment.json',{ schema_version: 1, tools: { node: { executable: process.execPath } }, files: {},
    commands:{'unit-test': {tool:'node', args:['--test','order.test.cjs']}}, bug_evidence:null });
  write('.notth/verification-policy.json',{schema_version:1, changes:{[id]:{
    acceptance:[{id:'AC1',description:'A duplicate order must not create an extra row.'}],
    checks:[{id:'unit-test',kind:'test',required:true,criteria:['AC1']}]
  }}});
}
test('explicit QUICK recovery checks the real runner against current bytes and never creates an OpenSpec', t => {
  const root = fixture(t); install(root,SOURCE); config(root);
  const app = path.join(root,'order.cjs');
  fs.writeFileSync(app,'module.exports = 2;');
  fs.writeFileSync(path.join(root,'order.test.cjs'),"const test=require('node:test');test('duplicate order',()=>require('node:assert/strict').equal(require('./order.cjs'),1));");
  const run = () => {
    const dry = cli(root,'run','verify','--change',id,'--dry-run','--format','json');
    assert.equal(dry.exit,0,JSON.stringify(dry.data)); assert.ok(dry.data.approval_digest);
    return cli(root,'run','verify','--change',id,'--approve',dry.data.approval_digest,'--format','json');
  };
  const recovery = () => cli(root,'recover','--change',id).data;
  assert.equal(recovery().execution.status,'NOT_RUN');
  assert.equal(run().data.status,'FAILED'); assert.equal(recovery().execution.status,'FAILED');
  fs.writeFileSync(app,'module.exports = 1;');
  const stale = recovery().execution;
  assert.equal(stale.status,'STALE');
  assert.equal(stale.historical_checks?.[0].status,'FAILED');
  assert.equal(run().data.status,'PASSED');
  const fresh = recovery();
  assert.equal(fresh.execution.status,'PASSED'); assert.equal(fresh.execution.checks[0].status,'PASSED');
  assert.equal(fresh.next_action,'CHECK_COMPLETION_GATE');
  assert.equal(fs.existsSync(path.join(root,'openspec/changes',id)),false);
  fs.unlinkSync(path.join(root,'.notth/verification-policy.json'));
  assert.equal(recovery().execution.status,'STALE'); assert.equal(recovery().accepted_scope,null);
});
test('a returning checkpointed agent gets the latest failing check and does not replay an uncertain external action', t => {
  const root=fixture(t); install(root,SOURCE); newChange(root,id); config(root);
  const base='openspec/changes/demo/';
  const write = (loc,v) => fs.writeFileSync(path.join(root,loc),JSON.stringify(v));
  write(base+'context.json',{ schema_version:1,change_id:id,revision:1,intent:{problem:'Duplicate order',outcome:'One row'},
    sources:[{id:'request',path:base+'proposal.md',sha256:digest(fs.readFileSync(path.join(root,base+'proposal.md'))),locator:'Order behavior'}],
    links:[{id:'AC1',kind:'requirement',source_refs:['request'],depends_on:[]}] });
  write(base+'checkpoint.json',{schema_version:1,change_id:id,phase:'verify',summary:'Applied candidate fix',next_action:'Deliver change',
    timestamp:time,baseline:[],completed:[],pending:[],in_progress:null,blockers:[],external_sources:[],
    operations:[{id:'report',action:'Notify teammate',target:'test-only recipient',status:'unknown',evidence:[]}]});
  fs.writeFileSync(path.join(root,'order.test.cjs'),"require('node:test')('duplicate order',()=>{throw Error('simulated defect')});");
  const preview=cli(root,'run','verify','--change',id,'--dry-run','--format','json').data;
  const run=cli(root,'run','verify','--change',id,'--approve',preview.approval_digest,'--format','json').data;
  assert.equal(run.status,'FAILED');
  for(const args of [['resume',id],['handoff',id],['recover','--change',id]]) {
    const view=cli(root,...args);
    assert.equal(view.data.execution?.status,'FAILED',JSON.stringify(view.data));
    assert.equal(view.data.execution.checks[0].id,'unit-test');
    assert.notEqual(view.data.next_action,'Deliver change');
  }
  assert.match(cli(root,'resume',id).data.next_action,/actual operation/);
  const memory=cli(root,'memory','--change',id).data;
  assert.equal(memory.records.find(r=>r.id==='working:verification')?.evidence_status,'FAILED');
});
