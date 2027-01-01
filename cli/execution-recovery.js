// Explicit, read-only CLI views revalidate source; hooks only carry historical pointers.
import { recoverSession, runtimeIntegrity } from '../core/runtime/session.js';
import { readLatestRun } from '../core/runtime/run-state.js';
import { safe, stat, encode, HarnessError, SLUG } from './files.js';
import { readConfig } from './project-config.js';
import { verificationGate } from './execution-gate.js';
import { resumePlan } from './checkpoint.js';

const POLICY = '.notth/verification-policy.json';
function scope(root, id) {
  if (typeof id !== 'string' || !SLUG.test(id) || id === 'archive') throw new HarnessError('Invalid recovery change ID');
  const policy = readConfig(root, POLICY);
  return Boolean(policy?.changes && Object.hasOwn(policy.changes, id));
}
export function currentExecution(root, id) {
  // Legacy checkpoint-only projects need neither a policy nor a verification run.
  if (!scope(root, id) && !readLatestRun(root,id)) return null;
  const state = verificationGate(root, id);
  // A verification pass is not a workflow/approval/release gate. Recovery must never
  // promote it to COMPLETE, and must not inject free text from a local result.
  const fallback = { PASSED: 'CHECK_COMPLETION_GATE', FAILED: 'REPAIR', STALE: 'REVERIFY', BLOCKED: 'INSPECT', NOT_RUN: 'VERIFY' };
  const next = state.status !== 'PASSED' && ['REPAIR','REVERIFY','INSPECT','VERIFY','STOP','ESCALATE','FIX_ENVIRONMENT','CHECK_CONFIGURATION'].includes(state.next_action)
    ? state.next_action : fallback[state.status];
  const checks = (state.checks || []).map(({ id, status, required }) => ({ id, status, required }));
  // STALE can mean no current check is valid, but knowing what was actually run
  // before the edit is useful for repair. Never label a previous check as a current pass.
  let recorded;
  if (!checks.length && state.run_id) {
    const last = readLatestRun(root,id);
    if (last?.run_id === state.run_id && last.checks.length <= 16)
      recorded = last.checks.filter(c => c && typeof c.id === 'string' && c.id.length <= 64 && SLUG.test(c.id)
        && ['PASSED','FAILED','BLOCKED','NOT_RUN'].includes(c.status)).map(c => ({ id:c.id, status:c.status }));
  }
  return { status: state.status, change_id: id, run_id: state.run_id ?? null,
    report_path: state.report_path ?? null, source_digest: state.source_digest ?? null, checks, ...(recorded?.length ? { historical_checks: recorded } : {}),
    next_action: next, authority: 'guidance-only', gate: ['aih','gate',id],
    ...(state.status === 'STALE' ? { revalidate_required: true } : {}) };
}
export function verifiedResumePlan(root, id) {
  const plan = resumePlan(root,id), execution = currentExecution(root,id);
  if (!execution) return plan;
  const blocked = execution.status !== 'PASSED';
  const reconcile = plan.operations_to_reconcile.length > 0 || plan.revalidate_required || plan.blockers.length > 0;
  return { ...plan, execution, status: reconcile || blocked ? 'blocked' : plan.status,
    revalidate_required: plan.revalidate_required || execution.status === 'STALE',
    next_action: plan.operations_to_reconcile.length ? 'Inspect actual operation outcomes before retrying.'
      : reconcile ? 'Reconcile checkpoint blockers and changed inputs before proceeding.'
      : blocked ? execution.next_action : plan.next_action };
}
function fit(report, budget) {
  if (!Number.isSafeInteger(budget) || budget < 1024 || budget > 65536) throw new HarnessError('Recovery budget must be 1024–65536 bytes');
  const needed = encode(report).length;
  if (needed <= budget) return report;
  return { status: 'blocked', executed: false, change_id: report.change_id, selection: report.selection,
    fits: false, budget_bytes: budget, required_bytes: needed, capsule: null,
    next_action: 'Recovery and verification state exceed the byte budget. Raise the budget or inspect canonical files before continuing.' };
}
export function recoverExecutionSession(root, options = {}) {
  const {changeId:id,host,sessionId,budget=8000} = options;
  const explicitQuick = id && !host && !sessionId && SLUG.test(id) && id !== 'archive'
    && !stat(safe(root,'openspec/changes/'+id+'/tasks.md'));
  const configured = explicitQuick && scope(root,id);
  if (explicitQuick && (configured || readLatestRun(root,id))) {
    runtimeIntegrity(root);
    // QUICK has no implied OpenSpec, guessed intent or remote effect history.
    const execution = currentExecution(root,id);
    return fit({ status: execution.status === 'PASSED' ? 'ok' : 'blocked', executed: false,
      selection: 'explicit', change_id: id, history_compacted: false, execution,
      accepted_scope: configured ? { path: POLICY, locator: 'changes.'+id+'.acceptance', authority: 'project-declared' } : null,
      next_action: execution.next_action, note: 'Verification-only recovery. No checkpoint context or external operations inferred.' },budget);
  }
  const plan = recoverSession(root,options);
  if (!plan.change_id || !plan.fits) return plan;
  const execution = currentExecution(root,plan.change_id);
  if (!execution) return plan;
  return fit({ ...plan, execution,
    status: plan.status === 'blocked' || execution.status !== 'PASSED' ? 'blocked' : plan.status,
    next_action: plan.status === 'blocked' ? plan.next_action : execution.status === 'PASSED'
      ? plan.capsule?.checkpoint?.next_action ?? plan.next_action : execution.next_action },budget);
}
