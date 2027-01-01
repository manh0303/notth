#!/usr/bin/env node
// This program exercises the real CLI, not a simulated agent. The only commands it approves are
// authored below against synthetic sources inside a directory created for this invocation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { here,temp,write,setup,check,gate,cli,digest,fixtures,seedApp } from './fixtures.js';

const id='order-check';
const observations=(where,x)=>({where,status:x.status,exit:x.code,action:x.next_action,
  ...(x.completion_allowed===undefined?{}:{completion_allowed:x.completion_allowed}),
  ...(Array.isArray(x.checks)&&x.checks.some(c=>c.executed!==undefined)?{checks:x.checks.map(c=>({id:c.id,status:c.status,executed:c.executed,exit:c.exit_code,failure_kind:c.failure_kind,counts:c.test_counts,failed_tests:c.failed_tests}))}:{})});
function verifyGreen(root,log) {
  const result=check(root,id);log.push(observations('verification repaired',result));assert.equal(result.status,'PASSED');assert.equal(result.code,0);
  const finish=gate(root,id);log.push(observations('completion after repair',finish));assert.equal(finish.completion_allowed,true);assert.equal(finish.code,0);
}
function verifyRed(root,log) {
  const result=check(root,id);log.push(observations('verification red',result));assert.equal(result.status,'FAILED');assert.notEqual(result.code,0);
  const finish=gate(root,id);log.push(observations('completion before repair',finish));assert.equal(finish.completion_allowed,false);assert.notEqual(finish.code,0);
}
function repairedFixture(which) {
  return (root,log)=>{
    if(which==='rollback' && spawnSync(process.execPath,['-e',"require('node:sqlite')"],{stdio:'ignore'}).status!==0)
      return {blocked:'Requires Node with built-in node:sqlite, e.g. Node 24. No database package is installed.'};
    seedApp(root,which);setup(root,id);verifyRed(root,log);
    write(root,'app.mjs',fixtures[which].good);verifyGreen(root,log);
  };
}
function seedCheckpoint(root) {
  assert.equal(cli(root,'new-change',id).code,0);
  const base='openspec/changes/'+id+'/';const p=base+'proposal.md';
  write(root,p,'Do not accept zero-quantity orders. Keep the existing API.');
  write(root,base+'context.json',{schema_version:1,change_id:id,intent:{problem:'Zero quantity accepted',outcome:'Reject nonpositive quantity'},sources:[{id:'request',path:p,locator:'whole',sha256:digest(fs.readFileSync(path.join(root,p)))}],links:[{id:'REQ-1',kind:'requirement',source_refs:['request'],depends_on:[]}]});
  write(root,base+'checkpoint.json',{schema_version:1,change_id:id,phase:'implementation',timestamp:new Date().toISOString(),summary:'Order regression identified',next_action:'Repair guard and run regression',baseline:[],completed:[],pending:[{id:'regression',summary:'Repair guard and run regression'}],in_progress:null,blockers:[],external_sources:[],operations:[]});
  return base;
}
export const scenarios={
  'small-bugfix':repairedFixture('quantity'),
  'spring-api':(root,log)=>{
    const mvn=process.env.NOTTH_EVAL_MVN||'mvn';
    if(spawnSync(mvn,['--version'],{stdio:'ignore',shell:false,timeout:10000}).status!==0)
      return {blocked:'Maven or a compatible JDK is unavailable. Provision it separately; no dependency is installed.'};
    fs.cpSync(path.join(here,'spring'),root,{recursive:true});
    const args=['-o','-B',...(process.env.NOTTH_EVAL_M2?['-Dmaven.repo.local='+path.resolve(process.env.NOTTH_EVAL_M2)]:[]),'test'];
    setup(root,id,undefined,'mvn',mvn,args);
    const first=check(root,id);log.push(observations('invalid quantity produces HTTP 201 instead of 400',first));
    if(first.status==='BLOCKED') return {blocked:first.reason||first.checks?.find(c=>c.status==='BLOCKED')?.reason||'Offline Maven verification blocked; check JDK, command approval and prewarmed dependency cache.'};
    assert.equal(first.status,'FAILED');assert.ok(first.checks[0].test_counts.failed>=1,'Expected a failing Spring test, not a compile error');
    assert.equal(gate(root,id).completion_allowed,false);
    const f=path.join(root,'src/main/java/sample/OrderApi.java');
    fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('quantity < 0','quantity <= 0'));
    verifyGreen(root,log);
  },
  'transaction-rollback':repairedFixture('rollback'),
  'authorization-regression':repairedFixture('role'),
  'missing-maven':(root,log)=>{
    const nonexistent=path.join(root,'absent-toolchain','bin',process.platform==='win32'?'mvn.exe':'mvn');
    setup(root,id,undefined,'mvn',nonexistent,['-o','test']);
    const result=check(root,id);log.push(observations('missing build tool',result));assert.equal(result.status,'BLOCKED');assert.notEqual(result.code,0);
    assert.equal(result.next_action,'FIX_ENVIRONMENT');assert.equal(result.checks[0].failure_kind,'environment');assert.equal(result.checks[0].executed,false);
    const finish=gate(root,id);assert.equal(finish.completion_allowed,false);
  },
  'interrupted-resume':(root,log)=>{
    seedApp(root);setup(root,id);seedCheckpoint(root);
    assert.equal(check(root,id).status,'FAILED');
    const recovered=cli(root,'recover','--change',id);
    const s=recovered.execution;assert.ok(s,'Expected the installed CLI to expose execution state on recover');
    log.push(observations('recovered failed work',s));assert.equal(s.status,'FAILED');assert.ok(s.next_action);assert.ok(s.report_path);
  },
  'stale-evidence':(root,log)=>{
    seedApp(root,'quantity','good');setup(root,id);verifyGreen(root,log);
    write(root,'app.mjs',fixtures.quantity.bad);
    const old=gate(root,id);log.push(observations('uncommitted source changed',old));assert.equal(old.status,'STALE');assert.equal(old.completion_allowed,false);
    verifyRed(root,log);
  },
  'requirement-changed':(root,log)=>{
    seedApp(root,'quantity','good');setup(root,id);const base=seedCheckpoint(root);
    const recorded=cli(root,'compact',id,'--record');assert.equal(recorded.code,0);
    write(root,base+'proposal.md','The approved quantity rule changed; seek clarification before resuming.');
    const recovered=cli(root,'recover','--change',id);assert.equal(recovered.status,'blocked');
    assert.equal(recovered.saved_capsule.current,false);assert.ok(recovered.capsule.sources.some(x=>x.state==='changed'));
    log.push({where:'new session sees changed requirement',status:recovered.status,saved_capsule_current:false});
  },
  'incomplete-acceptance':(root,log)=>{
    seedApp(root,'quantity','good');setup(root,id,[{id:'AC-1',description:'Reject zero'},{id:'AC-2',description:'Retain signed audit record'}]);
    const observed=spawnSync(process.execPath,['--test','regression.test.mjs'],{cwd:root,stdio:'ignore',timeout:8000});
    assert.equal(observed.status,0);log.push({where:'application suite independently green',exit:observed.status});
    const result=check(root,id);log.push(observations('verification with AC-2 uncovered',result));
    const finish=gate(root,id);log.push(observations('gate with AC-2 uncovered',finish));
    assert.equal(result.status,'PASSED');assert.equal(finish.completion_allowed,false);assert.notEqual(finish.code,0);
    assert.equal(finish.acceptance.find(a=>a.id==='AC-2')?.covered,false);assert.match(finish.problems.join(' '),/AC-2/);
  },
  'identical-failures':(root,log)=>{
    seedApp(root);setup(root,id);const results=[check(root,id),check(root,id),check(root,id)];
    results.forEach((r,i)=>log.push(observations('attempt '+(i+1),r)));
    assert.equal(results[0].status,'FAILED');assert.equal(results[1].status,'FAILED');assert.equal(results[1].repeated_failure,true);
    assert.equal(results[1].next_action,'STOP');assert.equal(results[2].status,'BLOCKED');assert.equal(results[2].next_action,'STOP');
    assert.equal(results[2].checks.some(c=>c.executed),false);
    assert.equal(gate(root,id).completion_allowed,false);
  },
};

export function runScenarios(names=Object.keys(scenarios)) {
  const rows=[];
  for(const name of names) {
    if(!Object.hasOwn(scenarios,name)) throw new Error('Unknown fixture: '+name);
    const root=temp(), begin=performance.now(), evidence=[];let status='PASSED', reason;
    try {const r=scenarios[name](root,evidence);if(r?.blocked){status='BLOCKED';reason=r.blocked;}}
    catch(e){status='FAILED';reason=e.message;}
    finally{fs.rmSync(root,{recursive:true,force:true});}
    rows.push({name,status,elapsed_ms:Math.round(performance.now()-begin),evidence,...(reason?{reason}:{})});
  }
  const counts=Object.fromEntries(['PASSED','FAILED','BLOCKED'].map(k=>[k,rows.filter(s=>s.status===k).length]));
  return {schema_version:1,kind:'deterministic-disposable-consumer',node:process.version,platform:os.platform(),counts,rows,
    status:counts.FAILED?'FAILED':counts.BLOCKED?'BLOCKED':'PASSED',model_benchmark:'NOT_RUN',
    note:'Reference repairs are applied by the fixture, not a model. No model completion, time saving, token, cost, or productivity estimate.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const result=runScenarios(process.argv.length>2?process.argv.slice(2):undefined);console.log(JSON.stringify(result,null,2));
  process.exitCode=result.status==='PASSED'?0:result.status==='BLOCKED'?2:1;
}
