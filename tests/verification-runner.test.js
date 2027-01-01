import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeTestCounts } from '../scripts/run-approved-check.js';
import { runVerification, readPlan, readLatestRun } from '../cli/verification-runner.js';

function setup(t,{checks,acceptance,commands}={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'notth-verify-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(p,v)=>{const name=path.join(root,p);fs.mkdirSync(path.dirname(name),{recursive:true});fs.writeFileSync(name,typeof v==='string'?v:JSON.stringify(v));};
  write('.notth/environment.json',{schema_version:1,tools:{node:{executable:process.execPath},mvn:{executable:path.join(root,'absent','mvn')}},files:{},commands:commands??{unit:{tool:'node',args:['--test','app.test.mjs']}},bug_evidence:null});
  write('.notth/verification-policy.json',{schema_version:1,changes:{quick:{acceptance:acceptance??[{id:'AC-1',description:'Order is accepted'}],checks:checks??[{id:'unit',criteria:['AC-1'],timeout_ms:20000}]}}});
  const body=value=>`import test from 'node:test';import assert from 'node:assert/strict';test('orderRule',()=>assert.equal(${value},true));`;
  write('app.test.mjs',body(true));
  const preview=()=>runVerification(root,{dryRun:true});
  const run=async (opts={})=>runVerification(root,{approval:(await preview()).approval_digest,...opts});
  return {root,write,body,preview,run};
}
test('dry-run and missing approval never execute or persist; policy changes invalidate approval', async t=>{
  const f=setup(t);const preview=await f.preview();
  assert.equal(preview.status,'NOT_RUN');assert.match(preview.approval_digest,/^[a-f0-9]{64}$/);
  assert.equal((await runVerification(f.root)).status,'BLOCKED');
  f.write('app.test.mjs',f.body(false));
  assert.equal((await runVerification(f.root,{approval:preview.approval_digest})).status,'BLOCKED');
  assert.equal(readLatestRun(f.root,'quick'),null);
});
test('real approved node:test repair loop; preserve prior failure and require a separate gate',async t=>{
  const f=setup(t);f.write('app.test.mjs',f.body(false));const bad=await f.run();
  assert.equal(bad.status,'FAILED');assert.equal(bad.next_action,'REPAIR');assert.equal(bad.failed_checks[0].exit_code,1);
  f.write('app.test.mjs',f.body(true));const good=await f.run();
  assert.equal(good.status,'PASSED',JSON.stringify(good));assert.equal(good.checks[0].test_counts.passed,1);
  assert.equal(good.completion_allowed,false);assert.equal(good.next_action,'CHECK_GATE');assert.equal(readLatestRun(f.root,'quick').run_id,good.run_id);
  assert.ok(fs.existsSync(path.join(f.root,bad.report_path)));
});
test('identical failures stop bounded retries without changing acceptance',async t=>{
  const f=setup(t);f.write('app.test.mjs',f.body(false));const a=await f.run(),b=await f.run(),c=await f.run();
  assert.equal(a.next_action,'REPAIR');assert.equal(b.next_action,'STOP');assert.equal(b.repeated_failure,true);
  assert.equal(c.status,'BLOCKED');assert.equal(c.next_action,'STOP');assert.equal(readLatestRun(f.root,'quick').run_id,b.run_id);
});
test('missing Maven yields actionable environment BLOCKED; no installs or auto-retries',async t=>{
  const f=setup(t,{commands:{unit:{tool:'mvn',args:['test']}}});const r=await f.run();assert.equal(r.status,'BLOCKED');assert.equal(r.next_action,'FIX_ENVIRONMENT');
  assert.deepEqual(r.checks[0].command.slice(1),['--offline','test']);assert.equal(r.checks[0].executed,false);
});
test('a test skip cannot pass even with exit 0',async t=>{
  const f=setup(t);f.write('app.test.mjs',"import test from 'node:test'; test.skip('orderRule',()=>{});");
  const r=await f.run();assert.equal(r.checks[0].exit_code,0);assert.equal(r.status,'NOT_RUN',JSON.stringify(r));
});
test('blocked on timeout or cancellation; no raw logs or inherited credentials saved',async t=>{
  const f=setup(t,{checks:[{id:'unit',criteria:['AC-1'],timeout_ms:700}]});
  f.write('app.test.mjs',"import test from 'node:test';test('orderRule',()=>{console.log('Bearer do-not-retain-hiqz');return new Promise(r=>setTimeout(r,15000))});");
  const r=await f.run();assert.equal(r.status,'BLOCKED');assert.equal(r.checks[0].reason,'timeout');
  assert.doesNotMatch(fs.readFileSync(path.join(f.root,r.report_path),'utf8'),/do-not-retain/);
  const controller=new AbortController();const p=f.run({signal:controller.signal});setTimeout(()=>controller.abort(),150);
  const cancelled=await p;assert.equal(cancelled.status,'BLOCKED');assert.match(cancelled.checks[0].reason,/cancel/i);
});
test('large output is bounded; source change during tests invalidates verification',async t=>{
  const f=setup(t);
  f.write('app.test.mjs',"import test from 'node:test';test('loud',()=>console.log('x'.repeat(1300000)));");
  const loud=await f.run();assert.equal(loud.status,'BLOCKED');assert.equal(loud.checks[0].reason,'output_limit');assert.ok(fs.statSync(path.join(f.root,loud.report_path)).size<12000);
  f.write('app.test.mjs',"import fs from 'node:fs';import test from 'node:test';test('mutates',()=>fs.writeFileSync('effect.sql','changed'));");
  const changed=await f.run();assert.equal(changed.status,'STALE');assert.notEqual(changed.source_before,changed.source_after);
});
test('literal argv/cwd policy rejects unsupported shell, unsafe argv and escapes; optional failure cannot replace required test',async t=>{
  const f=setup(t,{checks:[{id:'unit',criteria:['AC-1']},{id:'optional',criteria:[],required:false}],commands:{unit:{tool:'node',args:['--test','app.test.mjs']},optional:{tool:'mvn',args:['test']}}});
  assert.equal((await f.run()).status,'PASSED');const config=JSON.parse(fs.readFileSync(path.join(f.root,'.notth/environment.json')));
  const policyName='.notth/verification-policy.json',policy=JSON.parse(fs.readFileSync(path.join(f.root,policyName)));
  config.commands.unit.args=['-e','process.exit(0)'];f.write('.notth/environment.json',config);assert.throws(()=>readPlan(f.root,'quick'));
  config.commands.unit.args=['--test','a;b'];f.write('.notth/environment.json',config);assert.throws(()=>readPlan(f.root,'quick'));
  config.commands.unit.args=['--test','a.test.mjs'];config.tools.node.executable='bash';f.write('.notth/environment.json',config);assert.throws(()=>readPlan(f.root,'quick'));
  config.tools.node.executable=process.execPath;f.write('.notth/environment.json',config);policy.changes.quick.checks[0].cwd='../other';f.write(policyName,policy);assert.throws(()=>readPlan(f.root,'quick'));
  policy.changes.quick.checks[0].cwd='.';policy.changes.quick.checks[0].kind='command';f.write(policyName,policy);assert.throws(()=>readPlan(f.root,'quick'),/required application test/);
});
test('real npm script verifies tests, but a zero exit with a misleading free-standing count does not pass',async t=>{
  const f=setup(t);
  const env=JSON.parse(fs.readFileSync(path.join(f.root,'.notth/environment.json')));
  env.tools.npm={executable:'npm'};env.commands.unit={tool:'npm',args:['test']};f.write('.notth/environment.json',env);
  f.write('package.json',{scripts:{test:'node --test app.test.mjs'}});
  const command=readPlan(f.root,'quick').checks[0].command[0];
  if(!path.isAbsolute(command) || /\.(cmd|bat)$/i.test(command)) return t.skip('No shell-free npm executable on this host');
  assert.equal((await f.run()).status,'PASSED');
  f.write('package.json',{scripts:{test:'node no-tests.mjs'}});f.write('no-tests.mjs',"console.log('1 passed');");
  const empty=await f.run();assert.equal(empty.checks[0].exit_code,0);assert.equal(empty.status,'NOT_RUN');
});
test('receipts omit arbitrary console output and test subprocess does not inherit ambient credentials',async t=>{
  const f=setup(t);const envKey='NOTTH_SYNTHETIC_TEST_SECRET',prior=process.env[envKey];process.env[envKey]='notth-sentinel-private-314159';
  t.after(()=>{if(prior===undefined)delete process.env[envKey];else process.env[envKey]=prior;});
  f.write('app.test.mjs',`import assert from 'node:assert/strict';import test from 'node:test';test('authRule',()=>{console.log('Bearer notth-sentinel-private-314159');assert.equal(process.env.${envKey},undefined);});`);
  const pass=await f.run();assert.equal(pass.status,'PASSED');
  assert.doesNotMatch(fs.readFileSync(path.join(f.root,pass.report_path),'utf8'),/notth-sentinel-private-314159/);
});
test('dry-run does not leak malformed project values in a configuration diagnostic',async t=>{
  const f=setup(t);
  const cfg=JSON.parse(fs.readFileSync(path.join(f.root,'.notth/verification-policy.json')));cfg.changes.quick.checks[0].cwd='../do-not-leak-secret';f.write('.notth/verification-policy.json',cfg);
  const blocked=await f.preview();assert.equal(blocked.status,'BLOCKED');assert.doesNotMatch(JSON.stringify(blocked),/do-not-leak-secret/);
});
test('Node treating an empty file as one successful process is NOT_RUN, not a passing application test',async t=>{
  const f=setup(t);f.write('app.test.mjs','// no regression test registered\n');
  const r=await f.run();assert.equal(r.checks[0].exit_code,0);assert.equal(r.status,'NOT_RUN');
});
test('partial fresh JUnit XML cannot erase a skipped or failed test observed by the process',()=>{
  const xml={passed:1,skipped:0,failed:0};
  assert.deepEqual(mergeTestCounts({passed:3,skipped:1,failed:2},xml),{passed:3,skipped:1,failed:2});
  assert.deepEqual(mergeTestCounts({passed:0,skipped:0,failed:0},xml),xml);
});
for (const reporter of ['spec','tap']) test('structured '+reporter+' failures keep complete labels and omit credentials/headings',async t=>{
  const f=setup(t,{commands:{unit:{tool:'node',args:['--test','--test-reporter='+reporter,'app.test.mjs']}}});
  f.write('app.test.mjs',`import test from 'node:test';import assert from 'node:assert/strict';
test('wrong total is rejected',()=>assert.equal(1,2));
test('Bearer notth-sentinel-private-314159',()=>assert.equal(2,3));`);
  const r=await f.run();
  assert.equal(r.status,'FAILED');
  assert.deepEqual(r.checks[0].failed_tests,['wrong total is rejected']);
  assert.deepEqual(r.failed_checks[0].failed_tests,['wrong total is rejected']);
  assert.doesNotMatch(fs.readFileSync(path.join(f.root,r.report_path),'utf8'),/notth-sentinel-private|failing tests:/);
});
