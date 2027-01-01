// Execution boundary: only imported by the separately invoked, approved runner.
// Local test programs run with the caller's OS permissions. This is not a sandbox.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { safe } from '../cli/files.js';

const OUTPUT_LIMIT = 1024 * 1024, TAIL = 32 * 1024;
function environment() {
  // No API keys, proxy passwords, NODE_OPTIONS, JAVA_TOOL_OPTIONS or raw inherited env.
  const env = {};
  const allowed = /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|TMPDIR|JAVA_HOME|JDK_HOME|GRADLE_USER_HOME|LANG|LC_ALL)$/i;
  for (const [key,value] of Object.entries(process.env)) if (allowed.test(key)) env[key] = value;
  for (const key of Object.keys(env)) if (/^path$/i.test(key)) env[key] = env[key].split(path.delimiter).filter(v=>path.isAbsolute(v)).join(path.delimiter);
  return {...env, CI:'1', NO_COLOR:'1', FORCE_COLOR:'0', PYTHONDONTWRITEBYTECODE:'1', PIP_NO_INDEX:'1', npm_config_offline:'true', COREPACK_ENABLE_NETWORK:'0', npm_config_audit:'false', npm_config_fund:'false'};
}
// Read only bounded summaries of NEW/rewritten JUnit XML in well-known output
// directories. Never accept cached XML unchanged across the invocation.
function junitFiles(cwd) {
  const files = new Map();
  for (const dir of ['build/test-results/test','target/surefire-reports','target/failsafe-reports']) {
    const actual = path.dirname(safe(cwd,dir+'/.probe'));
    if (!fs.existsSync(actual)) continue;
    const handle = fs.opendirSync(actual);
    try { for(let e,n=0;(e=handle.readSync())!==null;) {
      if (++n > 2048) throw new Error('Report limit exceeded');
      if (!/^TEST-[\w.$-]+\.xml$/.test(e.name) || !e.isFile()) continue;
      const p=safe(cwd,dir+'/'+e.name), s=fs.statSync(p,{bigint:true});
      if(s.size<=1024n*1024n) files.set(p,String(s.mtimeNs)+':'+s.ctimeNs+':'+s.size+':'+s.ino);
    }} finally { handle.closeSync(); }
  }
  return files;
}
function freshJunit(cwd,before) {
  let passed=0,skipped=0,failed=0,read=0;
  for (const [name,identity] of junitFiles(cwd)) {
    if(before.get(name)===identity) continue;
    if(++read > 64) throw new Error('Report limit exceeded');
    const head=/<testsuite\s+([^>]{1,8192})>/.exec(fs.readFileSync(name,'utf8'))?.[1] ?? '';
    const value=k=>Number(new RegExp('(?:^|\\s)'+k+'=["\x27](\\d+)["\x27]').exec(head)?.[1] ?? NaN);
    const [tests,errors,fail,skip]=['tests','errors','failures','skipped'].map(value);
    if([tests,errors,fail,skip].every(Number.isSafeInteger)&&tests>=errors+fail+skip){passed+=tests-errors-fail-skip;skipped+=skip;failed+=errors+fail;}
  }
  return {passed,skipped,failed};
}
function counts(log) {
  const get = re => Number([...log.matchAll(re)].at(-1)?.[1] ?? 0);
  const nodeTotal=get(/^(?:#|ℹ) tests (\d+)\s*$/gm);
  if(nodeTotal>0) {
    const passed=get(/^(?:#|ℹ) pass (\d+)\s*$/gm);
    const failed=get(/^(?:#|ℹ) fail (\d+)\s*$/gm);
    const skipped=get(/^(?:#|ℹ) skipped (\d+)\s*$/gm)+get(/^(?:#|ℹ) todo (\d+)\s*$/gm)+get(/^(?:#|ℹ) cancelled (\d+)\s*$/gm);
    // Node also "passes" an empty file by treating the filename itself as one
    // test. Require an observed named subtest, not just successful file loading.
    const observedNames = [...log.matchAll(/^\s*(?:✔\s+|ok \d+ - )(.+?)\s*$/gm)]
      .map(m=>m[1].replace(/\s+\([\d.]+ms\)\s*$/,''));
    const observedTest = observedNames.some(name=>!/^.*\.(?:[cm]?[jt]sx?)$/i.test(name));
    if (passed+failed+skipped===nodeTotal) return {passed:observedTest?passed:0,skipped,failed};
  }
  const m=[...log.matchAll(/^(?:\[(?:INFO|WARNING|ERROR)\]\s*)?Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)/gm)].at(-1);
  if(m) return {passed:+m[1]-m[2]-m[3]-m[4],skipped:+m[4],failed:+m[2]+ +m[3]};
  // Match framework summary lines, never an arbitrary log containing "1 passed".
  const summary=log.split(/\r?\n/).filter(line=>
    /^\s*Tests(?:\s*:|\s{2,})\s*(?=\d)/.test(line) ||
    /^\s*=*\s*\d+ (?:passed|failed|skipped|xfailed|xpassed|error|deselected)\b.*\bin\s+\d+(?:\.\d+)?s\s*=*\s*$/.test(line)).at(-1)??'';
  const sum=re=>[...summary.matchAll(re)].reduce((n,v)=>n+Number(v[1]),0);
  return {passed:sum(/\b(\d+) passed\b/g),skipped:sum(/\b(\d+) (?:skipped|pending|todo|deselected|xpassed|xfailed)\b/g),failed:sum(/\b(\d+) (?:failed|errors?)\b/g)};
}
// Combined views may cover different modules. A partial fresh XML set cannot
// erase a skipped or failed test already observed in the process's summary.
export const mergeTestCounts = (summary,xml) => ({
  passed:Math.max(summary.passed,xml.passed), skipped:Math.max(summary.skipped,xml.skipped), failed:Math.max(summary.failed,xml.failed)
});
function failureIds(log) {
  const rows = new Set();
  const sensitive = /(?:password|passwd|bearer|token|secret|api[_-]?key|credential|authorization\s*[:=]|private[_-]?key|cookie\s*[:=]|[A-Za-z0-9_-]{36,}|\d{12,})/i;
  const sensitiveValues = Object.entries(process.env)
    .filter(([key,value]) => /(?:passw|secret|auth|token|api.?key|credentials?|cookie|private.?key)/i.test(key) && value.length >= 6)
    .map(([,value]) => value);
  for (const line of log.split(/\r?\n/)) {
    // Only label fields, never exception text, generic ERROR messages, paths
    // to a failed process, or the spec reporter's "failing tests:" heading.
    const name = (
      /^ *✖ +(.+?) +\(\d+(?:\.\d+)?ms\) *$/.exec(line)?.[1] ??
      /^ *not ok \d+ - (.+)$/.exec(line)?.[1] ??
      /^FAILED +([\w./-]+::[\w.:[\]()/-]+)(?: |$)/.exec(line)?.[1] ??
      /^\[ERROR\] +([\w.$]+\.[\w$]+)(?::\d+| +»)/.exec(line)?.[1]
    )?.trim();
    if (!name || !/^[A-Za-z][A-Za-z0-9 ./_:#()[\]$-]{0,119}$/.test(name)
      || /^(?:failing tests:|failures:|errors:)$/i.test(name) || /\.(?:[cm]?[jt]sx?)$/i.test(name)
      || /(?:^|\/)\.\.(?:\/|$)|^[A-Za-z]:/.test(name)
      || sensitive.test(name) || sensitiveValues.some(value => name.includes(value))) continue;
    rows.add(name);
    if (rows.size >= 12) break;
  }
  return [...rows];
}

export async function executeCheck(root,check,{signal}={}) {
  const start=performance.now(), cwd=check.cwd==='.'?root:path.dirname(safe(root,check.cwd+'/.cwd-probe'));
  const [exe,...args]=check.command, base=path.basename(exe).toLowerCase();
  const finish=(result,executed=false,exit_code=null)=>({...check,executed,exit_code,duration_ms:Math.max(0, Math.round(performance.now()-start)),...result});
  const blocked=(cause,reason)=>finish({status:'BLOCKED',failure_kind:cause,reason,failed_tests:[]});
  if(signal?.aborted) return blocked('infrastructure','Cancelled before execution');
  if(!path.isAbsolute(exe) || !fs.existsSync(exe)) return blocked('environment','Executable unavailable: configure an installed tool in .notth/machine.json');
  if(process.platform==='win32' && /\.(cmd|bat)$/i.test(exe)) return blocked('environment','Windows shell wrappers are not executed; configure a native executable or use an approved isolated Unix environment');
  if(/^(?:mvnw|gradlew)(?:\..+)?$/.test(base)) return blocked('configuration','Build wrappers may download tools: select an already installed Maven or Gradle executable');
  let before;
  try { before = /^(mvn|gradle)(?:\.exe)?$/.test(base) ? junitFiles(cwd) : null; }
  catch { return blocked('configuration','Unsafe or oversized test-report directory'); }
  const observed=await new Promise(resolve=>{
    let child, killed, killer, expiry, finished=false, bytes=0, tail=Buffer.alloc(0), spawnError, spawned=false;
    const group=process.platform!=='win32';
    const done=(code,termSignal)=>{
      if(finished) return; finished=true; clearTimeout(expiry); clearTimeout(killer);
      signal?.removeEventListener('abort',cancel);
      // No raw stdout/stderr retained; parsed counters and bounded non-secret test identifiers only.
      resolve({code,termSignal,spawnError,spawned,killed,bytes,log:tail.toString('utf8').replace(/\x1b\[[0-9;]*m/g,'')});
    };
    const terminate=reason=>{
      if(killed || finished) return; killed=reason;
      try { if (group && child.pid) process.kill(-child.pid,'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already gone */ }
      killer=setTimeout(()=>{ child.stdout?.destroy();child.stderr?.destroy();child.unref();done(null,'SIGKILL'); },1000);
    };
    const cancel=()=>terminate('cancelled');
    try { child=spawn(exe,args,{cwd,env:environment(),shell:false,stdio:['ignore','pipe','pipe'],windowsHide:true,detached:group}); }
    catch { spawnError='SPAWN'; done(null,null); return; }
    child.once('spawn',()=>{spawned=true;});
    child.once('error',e=>{spawnError=e.code??'SPAWN';});
    child.once('close',done);
    for(const stream of [child.stdout,child.stderr]) stream.on('data',buf=>{
      bytes+=buf.length; if(bytes>OUTPUT_LIMIT) return terminate('output_limit');
      tail=Buffer.concat([tail,buf]).subarray(-TAIL);
    });
    expiry=setTimeout(()=>terminate('timeout'),check.timeout_ms);
    signal?.addEventListener('abort',cancel,{once:true}); if(signal?.aborted) cancel();
  });
  const {log,spawnError,killed,termSignal,code,bytes,spawned} = observed;
  let status='PASSED',failure_kind=null,reason=null;
  let counter=counts(log);
  if(spawnError) {status='BLOCKED';failure_kind='environment';reason='Cannot launch executable ('+spawnError+'); check installation and permissions';}
  else if(killed||termSignal) {status='BLOCKED';failure_kind='infrastructure';reason=killed??'Process terminated by signal';}
  else if(code!==0 && /cannot find module|module not found|ModuleNotFoundError|No module named|command not found|not recognized as an internal|Could not resolve (?:dependencies|all files)|Could not find or load main class|JAVA_HOME.*not (?:set|defined)|offline mode|ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND|not found in the cache/i.test(log)) {status='BLOCKED';failure_kind='environment';reason='Required runtime, cached dependency, or module is unavailable; prepare it in an authorized environment';}
  else if(code!==0 && /permission denied|access is denied|operation not permitted/i.test(log)) {status='BLOCKED';failure_kind='environment';reason='Permission denied; inspect host permissions without changing them automatically';}
  else if(code!==0 && /Missing script:|Missing POM|no POM in this directory|does not contain a Gradle build|ERR_PNPM_NO_SCRIPT|unrecognized arguments:|could not find the selected project|Could not find ['"].*['"]/i.test(log)) {status='BLOCKED';failure_kind='configuration';reason='Configured verification entry point or build metadata is missing';}
  else if(check.kind==='test' && (/no tests (?:ran|found|collected)|no tests (?:to run|were executed)|No test files found/i.test(log))) {status='NOT_RUN';reason='No tests executed';}
  else if(code!==0) {status='FAILED';failure_kind='test';reason='Verification command returned nonzero';}
  else if(check.kind==='test') {
    if (before) { try {const xml=freshJunit(cwd,before); counter=mergeTestCounts(counter,xml);} catch {status='BLOCKED';failure_kind='configuration';reason='Invalid or oversized test-report output';} }
    if(status==='PASSED' && counter.failed>0) {status='FAILED';failure_kind='test';reason='Test summary contains failures';}
    else if(status==='PASSED' && (!counter.passed||counter.skipped>0)) {status='NOT_RUN';reason=counter.skipped?'Skipped or unexecuted tests reported':'No supported positive test count in output or fresh JUnit report';}
  }
  return finish({status,failure_kind,reason,failure_class:status==='FAILED'?(log.match(/\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|ComparisonFailure|AssertionFailedError|CompilationFailureException)\b/)?.[0]??null):null,failed_tests:status==='FAILED'?failureIds(log):[],test_counts:counter,output_bytes:bytes,output_retained:false},spawned,code);
}
