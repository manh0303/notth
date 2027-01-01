import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { temp,write } from '../evals/exec/fixtures.js';
import { spawnSync } from 'node:child_process';
import { seedPair,scorePair,compare,pilotCli,insideCheckout } from '../evals/exec/paired.js';
import { scenarios,runScenarios } from '../evals/exec/scenarios.js';

function dir(t){const r=temp();t.after(()=>fs.rmSync(r,{recursive:true,force:true}));return r;}
test('paired pilot defaults to no execution, counterbalances order and retains unknowns',async t=>{
  const root=dir(t), out=path.join(root,'trial');
  const r=await compare({out,pairs:2});
  assert.equal(r.status,'NOT_RUN');
  assert.deepEqual(r.rows.map(x=>x.condition),['without-harness','with-harness','with-harness','without-harness']);
  assert.ok(r.rows.every(x=>x.tokens===null&&x.acceptance===null&&x.elapsed_ms===null));
  assert.equal(r.task_completion_rate,null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out,'comparison.json'))),r);
  await assert.rejects(compare({out}),/EEXIST/);
});
test('paired output containment accepts different drives and siblings but rejects checkout descendants',()=>{
  const w=path.win32, p=path.posix;
  const root='D:\\a\\notth\\notth';
  assert.equal(insideCheckout(root,'C:\\Users\\runner\\AppData\\Local\\Temp',w),false);
  assert.equal(insideCheckout(root,'D:\\a\\notth\\scratch',w),false);
  assert.equal(insideCheckout(root,'D:\\a\\notth\\notth-other',w),false);
  assert.equal(insideCheckout(root,'d:\\a\\NOTTH\\NOTTH',w),true);
  assert.equal(insideCheckout(root,'D:\\a\\notth\\notth\\results',w),true);
  assert.equal(insideCheckout('/work/notth','/work/notth-other',p),false);
  assert.equal(insideCheckout('/work/notth','/work/notth/results',p),true);
});
test('independent scorer checks outcomes and never executes host edits',t=>{
  const root=dir(t);seedPair(root);
  assert.equal(scorePair(root).accepted_criteria,3);
  write(root,'policy.json',{minimum:1,maximum:20});assert.equal(scorePair(root).passed,true);
  // Removing an acceptance or modifying the runner must not make the evaluator green.
  write(root,'regression.test.mjs','');assert.equal(scorePair(root).passed,false);
  seedPair(root);write(root,'policy.json',{minimum:1,maximum:1});assert.equal(scorePair(root).criteria.preserve_maximum,false);
  write(root,'order.mjs','throw Error("do not execute");');assert.equal(scorePair(root).passed,false);
});
test('disposable scenario suite exercises user-facing verification and distinguishes it from model evaluation',()=>{
  assert.equal(Object.keys(scenarios).length,10);
  const r=runScenarios(['small-bugfix']);
  assert.equal(r.status,'PASSED',JSON.stringify(r.rows));
  assert.equal(r.model_benchmark,'NOT_RUN');
  assert.deepEqual(r.rows[0].evidence.map(x=>x.status),['FAILED','FAILED','PASSED','PASSED']);
});

test('live arm resolves the exact candidate CLI; baseline cannot call it via stale global PATH', {skip:process.platform==='win32'},t=>{
  for(const enabled of [false,true]){
    const shim=pilotCli(dir(t),enabled);
    assert.equal(shim.observed(),null);
    const r=spawnSync('aih',['--version'],{env:shim.env,encoding:'utf8'});
    assert.equal(r.status,enabled?0:127,r.stderr);
    assert.deepEqual(shim.observed(),{candidate_cli_calls:enabled?1:0,baseline_unavailable_calls:enabled?0:1,candidate_verify_calls:0});
  }
});
