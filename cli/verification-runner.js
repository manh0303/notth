// Called only by explicit "run verify"; init/update and advisory commands never
// import this execution path. No API, model, database or background agent.
import fs from 'node:fs';
import path from 'node:path';
import { digest, encode, safe } from './files.js';
import { readPlan, readLatestRun, approvalDigest } from './run-records.js';
import { sourceSnapshot } from './source-state.js';
import { executeCheck } from '../scripts/run-approved-check.js';
export { readPlan, readLatestRun } from './run-records.js';

const BUDGET = 3;
function configHint(error) {
  const m=String(error?.message??'');
  // Whitelist our fixed messages only; OS errors, JSON parse details and values
  // supplied by a malformed project must not be copied to agent feedback.
  if (/^(?:Invalid verification change ID|Declare a required application test, without duplicate check IDs|Unknown\/invalid environment command|Unsupported verification tool; use a supported test executable|Only literal test\/check invocations are supported; review the verification command|Verification args must be bounded, literal, non-secret values|Unknown or duplicate acceptance criterion on check|Check working directory is missing or unsafe|Invalid acceptance criteria|Invalid verification run history; inspect the preserved records before proceeding|Source scope contains a symlink or special file; use a real, disposable checkout)$/.test(m)) return m;
  if(m.startsWith('Define acceptance and named checks')) return 'Define acceptance and named checks for the selected change in .notth/verification-policy.json';
  return 'Inspect the verification policy, environment.json, local run records and scope limits; only safe project paths and literal test commands are accepted.';
}
const common = (change_id,status,next_action,reason) => ({change_id,status,next_action,reason,completion_allowed:false,checks:[],failed_checks:[]});
const statusOf = checks => ['BLOCKED','FAILED','NOT_RUN'].find(s => checks.some(c=>c.required && c.status===s)) ?? 'PASSED';
const file = (id,run,type) => '.notth/runs/'+id+'/'+run+'-'+type+'.json';
const now = () => new Date().toISOString();
function append(root,name,value) {
  const full=safe(root,name);
  fs.mkdirSync(path.dirname(full),{recursive:true,mode:0o700});
  // O_EXCL, never overwrite a previous start/result, even after interruption.
  fs.writeFileSync(safe(root,name),encode(value),{flag:'wx',mode:0o600});
}
function unrun(check,reason) {return {...check,status:'NOT_RUN',executed:false,exit_code:null,duration_ms:0,reason,failed_tests:[],failure_kind:null};}

export async function runVerification(root,{changeId='quick',dryRun=false,approval,signal}={}) {
  let plan,snapshot,previous;
  try {
    plan=readPlan(root,changeId); snapshot=sourceSnapshot(root,changeId).digest;
    previous=readLatestRun(root,changeId);
  } catch(error) {return common(changeId,'BLOCKED','CHECK_CONFIGURATION',configHint(error));}
  const approval_digest=approvalDigest(root,snapshot,plan.plan_digest);
  const preview={...common(changeId,'NOT_RUN','APPROVE','Review the exact commands and test code in an authorized isolated project; a digest is not permission.'),...plan,
    source_before:snapshot,approval_digest,checks:plan.checks.map(c=>unrun(c,'Preview only')),dry_run:dryRun};
  if(dryRun) return preview;
  if(approval!==approval_digest) return {...preview,status:'BLOCKED',reason:'Explicit current approval required; obtain consent in the host, then pass --approve with the reviewed preview digest.'};
  if(previous?.incomplete && Number.isSafeInteger(previous.pid)) {
    let active=true;
    try {process.kill(previous.pid,0);} catch(e){active=e.code!=='ESRCH';}
    if(active) return common(changeId,'BLOCKED','INSPECT','Another verification is active or its PID is still in use; do not start concurrently.');
  }
  const prior=previous?.plan_digest===plan.plan_digest?previous:null;
  const failures=Number.isInteger(prior?.failed_attempts)?prior.failed_attempts:0;
  if (failures>=BUDGET || (prior?.next_action==='STOP' && prior.source_before===snapshot))
    return {...common(changeId,'BLOCKED','STOP','Retry budget exhausted or identical failure. Inspect the cause before manually increasing review_cycle; do not weaken acceptance or skip tests.'),failed_attempts:failures};
  const n=Number(previous?.run_id??'0')+1;
  if(n>10000) return common(changeId,'BLOCKED','INSPECT','Verification history limit reached; preserve the records before opening a new task.');
  const run_id=String(n).padStart(8,'0'), report_path=file(changeId,run_id,'result');
  const start={schema_version:1,change_id:changeId,run_id,started_at:now(),pid:process.pid,plan_digest:plan.plan_digest,source_before:snapshot,approval_digest,failed_attempts:failures};
  try {append(root,file(changeId,run_id,'started'),start);} catch {return common(changeId,'BLOCKED','INSPECT','Cannot create new run; inspect concurrent execution, permissions and preserved history.');}
  const checks=[]; let drift=false, source_after=null, infrastructure=null;
  try {
    for (const c of plan.checks) {
      if(signal?.aborted){checks.push({...unrun(c,'Cancelled'),status:'BLOCKED',failure_kind:'infrastructure'});continue;}
      if(!drift && (sourceSnapshot(root,changeId).digest!==snapshot || readPlan(root,changeId).plan_digest!==plan.plan_digest)) drift=true;
      if(drift){checks.push(unrun(c,'Source or policy changed during verification'));continue;}
      checks.push(await executeCheck(root,c,{signal}));
    }
    source_after=sourceSnapshot(root,changeId).digest;
    drift ||= source_after!==snapshot || readPlan(root,changeId).plan_digest!==plan.plan_digest;
  } catch {infrastructure='Could not validate source, environment or runner state';}
  for(const c of plan.checks.slice(checks.length)) checks.push(unrun(c,'Run interrupted'));
  const status=infrastructure?'BLOCKED':drift?'STALE':statusOf(checks);
  const blocked=checks.find(c=>c.required && c.status==='BLOCKED');
  let next_action=status==='PASSED'?'CHECK_GATE':status==='FAILED'?'REPAIR':status==='STALE'?'REVERIFY':status==='NOT_RUN'?'CHECK_CONFIGURATION':blocked?.failure_kind==='environment'?'FIX_ENVIRONMENT':'INSPECT';
  const failed_checks=checks.filter(c=>c.status!=='PASSED').map(c=>({name:c.id,command:c.command,required:c.required,status:c.status,exit_code:c.exit_code,failure_kind:c.failure_kind,failed_tests:c.failed_tests,evidence:[report_path]}));
  const namedFailures=checks.filter(c=>c.required && c.status==='FAILED');
  // Do not claim two anonymous nonzero exits were the same defect. For named
  // tests this is a conservative signature, not a diagnosis of root cause.
  const signature=status==='FAILED' && namedFailures.every(c=>c.failed_tests.length>0)
    ? digest(encode(namedFailures.map(c=>[c.id,c.exit_code,c.failure_class,c.failed_tests,c.test_counts]))) : null;
  const identical=!!signature && prior?.failure_signature===signature;
  const failed_attempts=status==='PASSED'?0:failures+Number(status==='FAILED');
  if(status==='FAILED' && (identical||failed_attempts>=BUDGET)) next_action='STOP';
  const result={...start,finished_at:now(),source_after,status,checks,failed_checks,next_action,completion_allowed:false,
    reason:infrastructure??(drift?'Relevant source or policy changed during execution':null),failure_signature:signature,
    repeated_failure:identical,failed_attempts,retry_budget:BUDGET,report_path,
    evidence_boundary:'Local observations of an explicitly approved process, not signed attestations; only the completion gate decides eligibility.'};
  try {append(root,report_path,result);} catch {return common(changeId,'BLOCKED','INSPECT','Cannot persist run result; start remains incomplete, and old passes are not current.');}
  return result;
}
