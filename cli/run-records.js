// Read-only policy resolution. Importing this module never launches a process.
import fs from 'node:fs';
import path from 'node:path';
import { safe, digest, encode, isObject, SLUG, HarnessError } from './files.js';
import { readConfig } from './project-config.js';
import { loadEnvironment } from './environment.js';
export { readLatestRun } from '../core/runtime/run-state.js';

export const approvalDigest = (root,source,planDigest) => digest(encode({
  version:1,root:fs.realpathSync(root),source,plan:planDigest
}));
export const POLICY = '.notth/verification-policy.json';
const assert = (ok, msg) => { if (!ok) throw new HarnessError(msg); };
const keys = (v, allowed) => isObject(v) && Object.keys(v).every(k => allowed.includes(k));
const id = s => typeof s === 'string' && s.length <= 64 && SLUG.test(s);
const ac = s => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(s);
const safeText = s => typeof s === 'string' && s.trim() && s.length <= 384 && !/[\x00-\x1f\x7f]/.test(s);
const unique = values => new Set(values).size === values.length;
const sensitive = /(?:bearer\s|(?:password|passwd|secret|credential|authorization|api[_-]?key|(?:access[_-]?)?token)\s*[:=]|[a-z]+:\/\/)/i;
const targets = new Set(['test','test:unit','test:integration','test:api','test:ci','lint','typecheck','check','build']);

// Tools, paths and args are distinct fields. Do not expand arbitrary environment
// variables into the process or into a receipt. Secrets belong outside verification plans.
function declaredTool(root, name) {
  assert(safeText(name) && !sensitive.test(name) && !/[\x22\x27`$|;&<>]/.test(name), 'Invalid verification tool path; use a literal path in machine.json');
  const base = path.basename(name).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  assert(/^(?:node|npm|pnpm|mvnw?|gradlew?|python(?:3(?:\.\d+)?)?|pytest)$/.test(base), 'Unsupported verification tool; use a supported test executable');
  if (path.isAbsolute(name)) return { tool: name, base };
  if (/[\/\\]/.test(name)) {
    const rel = name.replace(/^\.\//,'');
    return { tool: safe(root, rel), base };
  }
  // Empty/relative PATH entries implicitly search the untrusted project; don't use them.
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(dir => path.isAbsolute(dir));
  const extensions = process.platform === 'win32' && !path.extname(name) ? ['.exe','.cmd','.bat'] : [''];
  for (const dir of dirs) for (const ext of extensions) {
    const candidate = path.join(dir,name + ext);
    try { if (fs.statSync(candidate).isFile()) { fs.accessSync(candidate, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK); return {tool:candidate,base}; } }
    catch { /* Missing or inaccessible; no executable fallback to cwd. */ }
  }
  return {tool:name,base};
}

function toolStamp(exe) {
  if (!path.isAbsolute(exe)) return null;
  try {
    const actual=fs.realpathSync(exe), info=fs.statSync(actual,{bigint:true});
    return digest(encode([actual,String(info.dev),String(info.ino),String(info.mode),String(info.size),String(info.mtimeNs),String(info.ctimeNs)]));
  } catch { return null; }
}
function checkArgs(base,args) {
  assert(args.length <= 32 && args.every(a => safeText(a) && !sensitive.test(a) && !/[\x22\x27`$|;&<>]/.test(a)), 'Verification args must be bounded, literal, non-secret values');
  // Narrow verification entry points. A project script/test is still code: human
  // approval of an inspected project AND host isolation are required.
  const rel = a => /^[a-zA-Z0-9_./:-]+$/.test(a) && !a.startsWith('-') && !a.startsWith('/') && !a.includes('..') && !/^[A-Za-z]:/.test(a);
  let valid = false;
  if (base === 'node') valid = args[0] === '--test' && args.slice(1).every(a => rel(a) || a === '--test-reporter=tap' || a === '--test-reporter=spec');
  if (['npm','pnpm'].includes(base)) valid = (args.length === 1 && args[0] === 'test') || (args.length === 2 && args[0] === 'run' && targets.has(args[1]));
  if (/^mvnw?$/.test(base)) valid = args.some(a => ['test','verify'].includes(a)) && args.every(a => ['test','verify','-o','--offline','-B','--batch-mode','--no-transfer-progress','-ntp'].includes(a) || /^-Dtest=[a-zA-Z0-9_.,#-]+$/.test(a) || (a.startsWith('-Dmaven.repo.local=') && path.isAbsolute(a.slice(19)) && !a.slice(19).split(/[\\/]/).includes('..')));
  if (/^gradlew?$/.test(base)) valid = args.some(a => /^(?::[\w-]+:)?(?:test|check)$/.test(a)) && args.every(a => /^(?::[\w-]+:)?(?:test|check)$/.test(a) || ['--offline','--no-daemon','--rerun-tasks','--console=plain'].includes(a));
  if (base === 'pytest' || base.startsWith('python')) {
    const rest = base === 'pytest' ? args : args[0] === '-m' && args[1] === 'pytest' ? args.slice(2) : null;
    valid = !!rest && rest.every(a => rel(a) || ['-q','-v','-x','--disable-warnings','--tb=short','--tb=line'].includes(a));
  }
  assert(valid, 'Only literal test/check invocations are supported; review the verification command');
}
export function readPlan(root,changeId='quick') {
  assert(id(changeId), 'Invalid verification change ID');
  const policy = readConfig(root,POLICY);
  assert(keys(policy,['schema_version','changes']) && policy.schema_version === 1 && isObject(policy.changes) && Object.hasOwn(policy.changes,changeId),
    'Define acceptance and named checks for this change in ' + POLICY);
  const change = policy.changes[changeId];
  assert(keys(change,['acceptance','checks','review_cycle']) && Array.isArray(change.acceptance) && change.acceptance.length > 0 && change.acceptance.length <= 64 &&
    change.acceptance.every(a => keys(a,['id','description']) && ac(a.id) && safeText(a.description) && !sensitive.test(a.description)) && unique(change.acceptance.map(a => a.id)), 'Invalid acceptance criteria');
  assert(Array.isArray(change.checks) && change.checks.length > 0 && change.checks.length <= 16, 'Declare 1 to 16 verification checks');
  const { shared, machine } = loadEnvironment(root);
  const criteria = new Set(change.acceptance.map(a=>a.id));
  const checks = change.checks.map(c => {
    assert(keys(c,['id','required','kind','criteria','cwd','timeout_ms']) && id(c.id) && Object.hasOwn(shared.commands,c.id), 'Unknown/invalid environment command');
    const required = c.required ?? true, kind = c.kind ?? 'test', cwd = c.cwd ?? '.', timeout_ms = c.timeout_ms ?? 60_000;
    assert(typeof required === 'boolean' && ['test','command'].includes(kind) && Number.isSafeInteger(timeout_ms) && timeout_ms >= 50 && timeout_ms <= 300_000, 'Invalid check policy or timeout (50–300000 ms)');
    assert(Array.isArray(c.criteria) && c.criteria.every(a => criteria.has(a)) && unique(c.criteria), 'Unknown or duplicate acceptance criterion on check');
    if (cwd !== '.') assert(typeof cwd === 'string' && cwd.length <= 200 && fs.existsSync(path.dirname(safe(root,cwd+'/.cwd-probe'))), 'Check working directory is missing or unsafe');
    const entry = shared.commands[c.id], selected = machine?.tools?.[entry.tool] ?? shared.tools[entry.tool];
    const {tool,base} = declaredTool(root,selected.executable); checkArgs(base,entry.args);
    return {id:c.id,required,kind,criteria:c.criteria,cwd,timeout_ms,tool_stamp:toolStamp(tool),command:[tool,...(/^(mvn|gradle)$/.test(base) && !entry.args.some(a=>['-o','--offline'].includes(a)) ? ['--offline'] : []),...entry.args]};
  });
  assert(unique(checks.map(c=>c.id)) && checks.some(c=>c.required && c.kind==='test'), 'Declare a required application test, without duplicate check IDs');
  const review_cycle = change.review_cycle ?? 1;
  assert(Number.isSafeInteger(review_cycle) && review_cycle >= 1 && review_cycle <= 1_000_000, 'Invalid review cycle');
  const plan = {change_id:changeId,acceptance:change.acceptance,checks,review_cycle};
  return {...plan,plan_digest:digest(encode(plan))};
}
