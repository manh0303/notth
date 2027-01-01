import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { install, SOURCE, newChange } from '../cli/harness.js';
import { ready } from '../cli/readiness.js';
import { completionGate } from '../cli/gate.js';
import { verificationGate } from '../cli/execution-gate.js';
import { sourceSnapshot } from '../cli/source-state.js';
import { readPlan, approvalDigest } from '../cli/run-records.js';

const id = 'fix-order', base = 'openspec/changes/' + id + '/', at = '2026-12-01T00:00:00Z';
function write(root, rel, doc) {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), {recursive:true});
  fs.writeFileSync(p, typeof doc === 'string' ? doc : JSON.stringify(doc));
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notth-execution-gate-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  write(root,'order.js','module.exports = x => x > 0;');
  write(root,'order.test.js',"const test=require('node:test'),assert=require('node:assert/strict');test('positive order',()=>assert.equal(require('./order.js')(1),true));");
  return root;
}
function policy(root, {acceptance = ['AC-1'], optional = false} = {}) {
  const command = {tool:'node',args:['--test','order.test.js']};
  write(root,'.notth/environment.json',{schema_version:1,tools:{node:{executable:process.execPath}},files:{},commands:{unit:command,secondary:command}});
  write(root,'.notth/verification-policy.json',{schema_version:1,changes:{[id]:{
    acceptance:acceptance.map(a=>({id:a,description:'Rule '+a})),
    checks:[{id:'unit',criteria:['AC-1']},...(optional?[{id:'secondary',required:false,criteria:[]}]:[])]}}});
}
// Synthetic policy/receipt fixtures exercise the *reader*; where noted execute the public application test separately.
// They do not claim a real runner invoked each branch or prove independent execution authenticity.
function record(root, number, status, {incomplete=false, mutate=()=>{}}={}) {
  const plan = readPlan(root,id), state = sourceSnapshot(root,id).digest;
  const n = String(number).padStart(8,'0'), dir = '.notth/runs/' + id + '/' + n;
  const start = {schema_version:1,change_id:id,run_id:n,started_at:at,plan_digest:plan.plan_digest,source_before:state,approval_digest:approvalDigest(root,state,plan.plan_digest)};
  write(root,dir+'-started.json',start);
  if (incomplete) return;
  const checks=plan.checks.map(c=>({...c,executed:true,duration_ms:2,exit_code:status==='FAILED'?1:0,
    status,test_counts:{passed:status==='PASSED'?1:0,failed:status==='FAILED'?1:0,skipped:0}}));
  const result={...start,finished_at:at,status,checks,source_after:state};mutate(result);
  write(root,dir+'-result.json',result);
}
function spec(root) {
  install(root,SOURCE);newChange(root,id);
  for (const name of ['design','proposal']) write(root,base+name+'.md','Reject invalid order');
  write(root,base+'tasks.md','- [x] Reject invalid order\n');
  write(root,base+'specs/'+id+'/spec.md','### Requirement: Reject invalid order\n#### Scenario: negative\nWHEN negative THEN reject');
  write(root,base+'decisions.json',{schema_version:1,reviewed:true,decisions:[]});
}
const approval = {stage:'review-spec',role:'spec-owner',source_ref:'ticket:42',by:'Fixture reviewer',at};
const approve=(root,rows)=>write(root,base+'approvals.json',{schema_version:1,workflow:'spec-to-code',approvals:rows});

test('a fresh OpenSpec change cannot enter deliver or complete with a manual passing check', t => {
  const r=fixture(t);install(r,SOURCE);newChange(r,id);
  const entry=ready(r,id,'deliver','spec-to-code');
  assert.equal(entry.status,'blocked');assert.equal(entry.completion_allowed,false);
  assert.ok(entry.prerequisites.includes('review'));assert.ok(entry.problems.some(p=>/approval/.test(p)));
  write(r,base+'verification.json',{schema_version:1,checks:[{name:'manual',status:'passed',evidence:'looks good'}]});
  assert.equal(completionGate(r,id,{stage:'deliver'}).status,'NOT_RUN');
});

test('latest attempt wins: changed application fails a real test; old success stays historical', t => {
  const root=fixture(t);spec(root);approve(root,[approval]);policy(root);
  const env={...process.env}; delete env.NODE_TEST_CONTEXT;
  const application=()=>spawnSync(process.execPath,['--test','order.test.js'],{cwd:root,encoding:'utf8',env}).status;
  assert.equal(application(),0);record(root,1,'PASSED');
  assert.equal(ready(root,id,'review').status,'ready');
  write(root,'order.js','module.exports = () => false;');
  assert.equal(verificationGate(root,id).status,'STALE');
  assert.equal(application(),1);record(root,2,'FAILED');
  write(root,base+'approvals.json',{schema_version:1,workflow:'spec-to-code',approvals:[approval]});
  assert.equal(ready(root,id,'review').status,'blocked');assert.equal(completionGate(root,id).status,'FAILED');
  record(root,3,'PASSED',{incomplete:true});assert.equal(completionGate(root,id).status,'BLOCKED');
  assert.ok(fs.existsSync(path.join(root,'.notth/runs/'+id+'/00000001-result.json')));
});

test('QUICK needs no spec, all required checks and each independent acceptance criterion do matter', t => {
  const r=fixture(t);policy(r,{optional:true});
  assert.equal(completionGate(r,id).status,'NOT_RUN');record(r,1,'PASSED',{mutate:row=>{row.checks[1]={...row.checks[1],status:'FAILED',exit_code:1};}});
  assert.equal(completionGate(r,id,{stage:'deliver'}).completion_allowed,true);
  policy(r,{acceptance:['AC-1','AC-2']});
  assert.equal(completionGate(r,id).status,'STALE');record(r,2,'PASSED');
  assert.equal(completionGate(r,id).status,'NOT_RUN');assert.match(completionGate(r,id).problems.join(),/AC-2/);
  policy(r); record(r,3,'PASSED',{mutate:x=>{x.checks=[];}});
  assert.equal(completionGate(r,id).status,'NOT_RUN');
  record(r,4,'PASSED',{mutate:x=>{x.checks[0].test_counts={passed:0,failed:0,skipped:1};}});
  assert.equal(completionGate(r,id).status,'BLOCKED');
  record(r,5,'PASSED',{mutate:x=>{x.checks[0].command=['manual'];}});
  assert.equal(completionGate(r,id).status,'BLOCKED');
});

test('stage entry, source-bound review completion and eligibility are distinct', t => {
  const r=fixture(t);spec(r);policy(r);approve(r,[approval]);record(r,1,'PASSED');
  const review=completionGate(r,id);
  assert.equal(review.status,'BLOCKED');assert.equal(review.next_action,'RECORD_REVIEW');assert.equal(review.completion_allowed,false);
  const entry=ready(r,id,'review','spec-to-code');assert.equal(entry.status,'ready');assert.equal(entry.completion_allowed,false);
  assert.equal(completionGate(r,id,{stage:'deliver'}).status,'BLOCKED');
  const reviewer={...approval,stage:'review',role:'reviewer',source_ref:review.review_ref};
  approve(r,[approval,reviewer]);assert.equal(completionGate(r,id).status,'PASSED');
  assert.equal(completionGate(r,id,{stage:'deliver'}).status,'PASSED');
  record(r,2,'PASSED');assert.equal(completionGate(r,id,{stage:'deliver'}).status,'BLOCKED');
  assert.throws(()=>completionGate(r,id,{stage:'discover'}), /review or deliver/);
  const other=fixture(t);
  // Record copied intact from a different workspace is internally consistent, not approved here.
  fs.cpSync(r,other,{recursive:true});assert.equal(verificationGate(other,id).status,'BLOCKED');
});

test('source fingerprint observes tracked and untracked edits, renames, test and requirement bytes, not checkpoint writes', t => {
  const r=fixture(t);policy(r);const read=()=>sourceSnapshot(r,id).digest;
  const git=(...args)=>assert.equal(spawnSync('git',args,{cwd:r}).status,0);
  git('init','-q');git('add','order.js');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
  const committed=read();write(r,'order.js','module.exports = () => false;');assert.notEqual(read(),committed);
  git('add','order.js');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','changed');
  assert.notEqual(read(),committed);const a=read();
  write(r,'src/build/logic.js','1');const b=read();assert.notEqual(b,a);
  fs.renameSync(path.join(r,'src/build/logic.js'),path.join(r,'src/build/next.js'));assert.notEqual(read(),b);
  write(r,base+'context.json','{"intent":"new requirement"}');const c=read();
  write(r,base+'checkpoint.json','new handoff');write(r,'.notth/sessions/fixture.json','{}');assert.equal(read(),c);
  write(r,'order.test.js','another test');assert.notEqual(read(),c);
  write(r,'.env','FAKE=one');const local=read();write(r,'.env','FAKE=two');assert.notEqual(read(),local);
  assert.doesNotMatch(JSON.stringify(sourceSnapshot(r,id)),/FAKE|one|two/);
});

test('source symlinks fail closed rather than hashing only the link text', {skip:process.platform==='win32'}, t => {
  const r=fixture(t);policy(r);record(r,1,'PASSED');fs.symlinkSync('order.js',path.join(r,'link.js'));
  assert.equal(completionGate(r,id).status,'BLOCKED');
});
