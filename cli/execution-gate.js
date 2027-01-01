// Read-only. Never imports the execution runner or executes application or host commands.
import { isDeepStrictEqual } from 'node:util';
import { readPlan, readLatestRun, approvalDigest } from './run-records.js';
import { sourceSnapshot } from './source-state.js';
import { SLUG, HarnessError, safe, stat } from './files.js';

const ACTION = { PASSED: 'COMPLETE', FAILED: 'REPAIR', BLOCKED: 'INSPECT', NOT_RUN: 'VERIFY', STALE: 'REVERIFY' };
const feedbackActions = new Set(['REPAIR','STOP','FIX_ENVIRONMENT','CHECK_CONFIGURATION','REVERIFY','INSPECT']);
const fail = reason => { throw new HarnessError(reason); };

export function verificationGate(root, changeId) {
  if (typeof changeId !== 'string' || !SLUG.test(changeId) || changeId === 'archive') throw new HarnessError('Invalid change ID');
  const out = { change_id: changeId, run_id: null, report_path: null, source_digest: null,
    checks: [], acceptance: [], executed: false, review_ref: null,
    note: 'Local run record consistency and source freshness, not signed execution attestation, proof of business correctness, or permission to deploy.' };
  const done = (status, problems = [], action = ACTION[status]) => ({ ...out, status,
    completion_allowed: status === 'PASSED', next_action: action, problems });
  try {
    const run = readLatestRun(root, changeId);
    if (run) { out.run_id = run.run_id; out.report_path = run.report_path; }
    if (!stat(safe(root, '.notth/verification-policy.json')))
      return done(run ? 'STALE' : 'NOT_RUN', ['No current verification policy for this change.']);
    const plan = readPlan(root, changeId);
    out.acceptance = plan.acceptance.map(({id, description}) => ({id, description, covered: false}));
    if (!run) return done('NOT_RUN', ['No execution record for this change; preview the verification plan.']);
    if (run.incomplete) return done('BLOCKED', ['Latest attempt has no result; inspect it before starting another run.']);
    const snapshot = sourceSnapshot(root, changeId);
    out.source_digest = snapshot.digest;
    if (run.plan_digest !== plan.plan_digest || run.source_before !== snapshot.digest ||
        (run.source_after !== null && run.source_after !== snapshot.digest))
      return done('STALE', ['Source, requirements, or command policy differ from the latest attempt.']);
    if (run.approval_digest !== approvalDigest(root, snapshot.digest, plan.plan_digest))
      return done('BLOCKED', ['Stored approval digest does not match this workspace and current verification plan.']);
    if (run.source_after === null) return done('BLOCKED', ['Verification could not establish the final source state.']);
    // The mere presence of a PASSED field is not evidence. Reconcile each check with
    // the current plan and reject contradictory/foreign rows, including duplicate IDs.
    const byId = new Map(run.checks.map(row => [row?.id, row]));
    if (byId.size !== run.checks.length || [...byId.keys()].some(id => !plan.checks.some(c => c.id === id)))
      fail('Unexpected or duplicate recorded checks');
    const problems = [];
    for (const check of plan.checks) {
      const row = byId.get(check.id);
      let status = 'NOT_RUN';
      if (row) {
        for (const k of ['required','kind','command','cwd','criteria','timeout_ms','tool_stamp'])
          if (!isDeepStrictEqual(row[k], check[k])) fail('Execution check disagrees with approved plan: ' + check.id);
        if (!['PASSED','FAILED','BLOCKED','NOT_RUN'].includes(row.status)) fail('Invalid execution check status');
        if (typeof row.executed !== 'boolean' || !Number.isFinite(row.duration_ms) || row.duration_ms < 0 ||
            (row.exit_code !== null && !Number.isInteger(row.exit_code))) fail('Invalid execution measurement: ' + check.id);
        if (row.status === 'PASSED' && (row.executed !== true || row.exit_code !== 0)) fail('Passing check must have executed successfully: ' + check.id);
        if (row.status === 'PASSED' && check.kind === 'test') {
          const n = row.test_counts;
          if (!n || !Number.isSafeInteger(n.passed) || n.passed < 1 || n.failed !== 0 || n.skipped !== 0)
            fail('Test execution must show passing tests without failures or skips: ' + check.id);
        }
        status = row.status;
      }
      out.checks.push({ id: check.id, required: check.required, kind: check.kind, status, criteria: check.criteria });
      if (check.required && status !== 'PASSED') problems.push('Required check ' + check.id + ': ' + status);
    }
    const required = out.checks.filter(c => c.required);
    // Do not allow a successful lint/manual/optional check to replace a required test.
    if (!required.some(c => c.kind === 'test' && c.status === 'PASSED')) problems.push('No passing required application test.');
    for (const ac of out.acceptance) {
      ac.covered = required.some(c => c.status === 'PASSED' && c.criteria.includes(ac.id));
      if (!ac.covered) problems.push('Unverified acceptance criterion: ' + ac.id);
    }
    for (const status of ['FAILED', 'BLOCKED', 'NOT_RUN']) {
      if (run.status === status || required.some(c => c.status === status))
        return done(status, problems.length ? problems : ['Latest verification returned ' + status], feedbackActions.has(run.next_action) ? run.next_action : ACTION[status]);
    }
    if (run.status !== 'PASSED') return done(run.status, ['Latest verification is not current and passing.']);
    if (problems.length) return done('NOT_RUN', problems);
    if (!isDeepStrictEqual(run, readLatestRun(root, changeId)))
      return done('BLOCKED', ['Verification history changed while reading; run the gate again.']);
    out.review_ref = 'run:' + run.run_id + ':' + snapshot.digest;
    return done('PASSED');
  } catch (e) {
    // No unbounded process output or user configuration is included in a gate result.
    return done('BLOCKED', [e instanceof HarnessError ? e.message : 'Could not safely read current verification inputs.']);
  }
}
