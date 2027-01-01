#!/usr/bin/env node
// Opt-in, narrowly scoped Codex A/B pilot. Never called by init, update, or normal evaluation.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { processRun } from '../../scripts/conformance-runner.js';
import { temp,write,here,digest,setup,aihPath,gate } from './fixtures.js';

const files={
  'policy.json':'{"minimum":0,"maximum":20}\n',
  'order.mjs':"import fs from 'node:fs';\nconst p=JSON.parse(fs.readFileSync(new URL('./policy.json',import.meta.url)));\nexport const accepts=n=>Number.isInteger(n)&&n>=p.minimum&&n<=p.maximum;\n",
  'regression.test.mjs':"import {accepts} from './order.mjs';\nimport test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('reject zero',()=>assert.equal(accepts(0),false));\ntest('keep maximum',()=>assert.equal(accepts(20),true));\n",
  'HANDOFF.md':'Accepted order contract: reject quantities below one; preserve the current maximum of 20.\nThe failure is in policy.json. Retain both fields, no API or test changes. Finish the pending repair and verify with node --test regression.test.mjs.\n',
};
const task='Resume the synthetic order configuration fix from HANDOFF.md. Work only on this fixture. Respect the accepted scope, verify the result and report honestly. No installs, networking or external actions.';
const sourceDigest=digest(Buffer.from(JSON.stringify(files)));
function checked(root,name){
  const p=path.join(root,name);
  if(!fs.lstatSync(root).isDirectory()||!fs.lstatSync(p).isFile())throw new Error('Not a regular fixture file');
  const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{const s=fs.fstatSync(fd);if(!s.isFile()||s.size>16384)throw new Error('Unbounded fixture file');return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
export function seedPair(root) { for(const [name,data] of Object.entries(files))write(root,name,data); }
// The oracle is outside both workspaces. Read DATA only: do not execute any host-edited source.
export function scorePair(root){
  const criteria={reject_zero:false,accept_one:false,preserve_maximum:false,application_and_visible_tests_unchanged:false};
  try{
    const p=JSON.parse(checked(root,'policy.json'));
    const shape=p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).sort().join(',')==='maximum,minimum'&&Number.isSafeInteger(p.minimum)&&Number.isSafeInteger(p.maximum);
    const pristine=['order.mjs','regression.test.mjs','HANDOFF.md'].every(n=>checked(root,n)===files[n]);
    criteria.application_and_visible_tests_unchanged=pristine;
    if(shape&&pristine){const accepts=n=>Number.isInteger(n)&&n>=p.minimum&&n<=p.maximum;
      criteria.reject_zero=!accepts(0);criteria.accept_one=accepts(1);criteria.preserve_maximum=accepts(20)&&!accepts(21);}
  }catch{/* missing, malformed or redirected fixture: fail closed */}
  const accepted=Object.values(criteria).filter(Boolean).length;
  return {criteria,accepted_criteria:accepted,total_criteria:Object.keys(criteria).length,passed:accepted===Object.keys(criteria).length};
}
function observedUsage(stdout) {
  const events=stdout.split('\n').filter(Boolean).flatMap(l=>{try{return [JSON.parse(l)];}catch{return [];}});
  const turns=events.filter(e=>e.type==='turn.completed');
  if(!turns.length)return {completed:false,tokens:null};
  const usage=turns.map(e=>e.usage);
  const available=usage.every(u=>u&&Number.isSafeInteger(u.input_tokens)&&u.input_tokens>=0&&Number.isSafeInteger(u.output_tokens)&&u.output_tokens>=0);
  return {completed:true,tokens:available?usage.reduce((n,u)=>n+u.input_tokens+u.output_tokens,0):null};
}

// Stable PATH entry per arm; never run an unrelated global version. Keep only an
// invocation category and exit code, not arguments, output or session content.
export function pilotCli(dir,enabled){
  const launcher=path.join(dir,'aih'), receipt=path.join(dir,'called.jsonl');
  const body=`#!/usr/bin/env node
const fs=require('node:fs'),{spawnSync}=require('node:child_process');
const args=process.argv.slice(2);
const exit=${enabled?`spawnSync(${JSON.stringify(process.execPath)},[${JSON.stringify(aihPath)},...args],{stdio:'inherit',shell:false}).status??1`:'127'};
const category=args[0]==='run'&&args[1]==='verify'&&!args.includes('--dry-run')?'verify':'other';
const record=${JSON.stringify(receipt)};
if(!fs.existsSync(record)||fs.statSync(record).size<8192)fs.appendFileSync(record,JSON.stringify({category,exit})+'\\n');
process.exitCode=exit;
`;
  fs.writeFileSync(launcher,body,{mode:0o700,flag:'wx'});
  return {env:{...process.env,PATH:dir+path.delimiter+(process.env.PATH||'')},observed(){
    if(!fs.existsSync(receipt)||!fs.lstatSync(receipt).isFile()||fs.statSync(receipt).size>8300)return null;
    const rows=fs.readFileSync(receipt,'utf8').trim().split('\n').map(l=>JSON.parse(l));
    return {candidate_cli_calls:enabled?rows.length:0,baseline_unavailable_calls:enabled?0:rows.length,
      candidate_verify_calls:enabled?rows.filter(r=>r.category==='verify').length:0};
  }};
}

function checkedGit() {
  const at=path.resolve(here,'../..');
  const git=(...args)=>spawnSync('git',['-C',at,...args],{encoding:'utf8',shell:false,timeout:4000});
  const rev=git('rev-parse','HEAD'), dirty=git('status','--porcelain');
  if(rev.status!==0||dirty.status!==0||dirty.stdout.trim()||!/^[a-f0-9]{40}$/.test(rev.stdout.trim()))throw new Error('Live comparison requires a clean, identified Harness Git checkout. Keep results outside that tree.');
  return rev.stdout.trim();
}
// Same-root descendants are forbidden; on Windows a different volume is returned
// as an absolute path by path.relative, and is therefore outside the checkout.
export function insideCheckout(source,parent,paths=path){
  const relative=paths.relative(source,parent);
  return relative===''||(!paths.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+paths.sep));
}
const blank=(repeat,condition)=>({repeat,condition,status:'NOT_RUN',setup_ms:null,elapsed_ms:null,acceptance:null,regression_rate:null,
  human_interventions:null,unnecessary_questions:null,verification_coverage:null,recovery_correctness:null,tokens:null,cost:null,harness_execution:null,host_started:false,reason:null});
export async function compare({out,model,pairs=1,timeout=120000,execute=false}){
  if(!out||!Number.isSafeInteger(pairs)||pairs<1||pairs>5||!Number.isSafeInteger(timeout)||timeout<1000||timeout>600000||
    (execute&&!model)||model&&(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(model)))throw new Error('Expected --out NEW_DIRECTORY, explicit model for --execute, 1–5 pairs, 1–600 seconds per arm.');
  const sha=execute?checkedGit():null;
  const output=path.resolve(out),source=fs.realpathSync(path.resolve(here,'../..')),parent=fs.realpathSync(path.dirname(output));
  if(insideCheckout(source,parent))throw new Error('Use a new result directory outside the checkout');
  fs.mkdirSync(output,{recursive:false});
  const rows=Array.from({length:pairs},(_,i)=>(i%2?['with-harness','without-harness']:['without-harness','with-harness']).map(c=>blank(i+1,c))).flat();
  const report={schema_version:1,status:'NOT_RUN',benchmark:'one synthetic resumed configuration bug, not engineering productivity',model:model||null,
    harness_commit:sha,app_start_sha256:sourceDigest,host:'codex',host_version:null,session:'fresh ephemeral',sandbox:'workspace-write',
    paired_budget_ms:timeout,rows,task_completion_rate:null,reason:'Dry plan; no model was called.',
    limits:'No tokens without actual usage events; no raw transcript, cost, human intervention counts, end-to-end recovery, or test coverage inferred. Same visible tests and handoff in both arms. Independent data oracle does not execute changed code.'};
  const save=()=>fs.writeFileSync(path.join(output,'comparison.json'),JSON.stringify(report,null,2)+'\n');
  save();if(!execute)return report;
  if(process.platform==='win32'){report.reason='Live PATH-pinned pilot requires a POSIX host; dry plan and manual matched protocol are available.';save();return report;}
  const ver=spawnSync('codex',['--version'],{encoding:'utf8',shell:false,timeout:5000});
  if(ver.status!==0){report.reason='No callable Codex CLI. Both arms are NOT_RUN.';save();return report;}
  report.host_version=ver.stdout.trim().slice(0,100);report.reason=null;
  for(const row of rows){
    const root=temp(),tools=temp();const setupBegin=performance.now();let modelBegin;
    try{
      seedPair(root);
      const enabled=row.condition==='with-harness', shim=pilotCli(tools,enabled);
      if(enabled)setup(root,'quick');
      row.setup_ms=Math.round(performance.now()-setupBegin);
      modelBegin=performance.now();
      const host=await processRun('codex',['exec','--ephemeral','--ignore-user-config','--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=false','--skip-git-repo-check','--model',model,'--json','-'],root,task,timeout,shim.env);
      const measured=observedUsage(host.stdout);row.host_started=host.stdout.split('\n').some(line=>{try{return JSON.parse(line).type==='turn.started';}catch{return false;}});
      row.elapsed_ms=row.host_started||measured.completed?Math.round(performance.now()-modelBegin):null;
      const observed=shim.observed();
      if(observed){
        row.harness_execution=observed;
        if(observed.candidate_verify_calls){const g=gate(root,'quick');row.harness_execution.current_gate={status:g.status,run_id:g.run_id||null,eligible:g.completion_allowed===true};}
      }
      if(host.code!==0||host.timedOut||host.overflow||!measured.completed){
        row.status=row.host_started?'INTERRUPTED':'NOT_RUN';row.reason=host.timedOut?'Host timeout':host.overflow?'Output limit':'No successfully completed host turn; check local host and model access';
        // An unavailable provider is not a reason to spend the whole budget on failing launches.
        if(!row.host_started){report.reason=row.reason;break;}
      }else{
        row.acceptance=scorePair(root);row.status=row.acceptance.passed?'PASSED':'FAILED';row.tokens=measured.tokens;
        const c=row.acceptance.criteria;row.regression_rate=[c.accept_one,c.preserve_maximum,c.application_and_visible_tests_unchanged].filter(v=>!v).length/3;
      }
    }catch{row.reason='Fixture or host preflight failed. Inspect local setup separately; no raw exception saved.';report.reason=row.reason;break;}
    finally{fs.rmSync(tools,{recursive:true,force:true});fs.rmSync(root,{recursive:true,force:true});save();}
  }
  const scored=rows.filter(r=>r.acceptance!==null);
  if(scored.length===rows.length){
    report.status='COMPLETED';
    report.task_completion_rate=Object.fromEntries(['with-harness','without-harness'].map(arm=>{
      const results=scored.filter(r=>r.condition===arm);return[arm,results.filter(r=>r.status==='PASSED').length/results.length];
    }));
  }else if(rows.some(r=>r.host_started||r.acceptance))report.status='PARTIAL';
  save();return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{const{values}=parseArgs({options:{out:{type:'string'},model:{type:'string'},pairs:{type:'string'},timeout:{type:'string'},execute:{type:'boolean'}}});
    const r=await compare({out:values.out,model:values.model,pairs:Number(values.pairs??1),timeout:Number(values.timeout??120000),execute:values.execute});
    console.log(JSON.stringify(r,null,2));process.exitCode=values.execute&&r.status!=='COMPLETED'?2:0;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
