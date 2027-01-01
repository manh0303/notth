import path from 'node:path';
import { HarnessError, safe, stat, SLUG } from './files.js';
import { verificationGate } from './execution-gate.js';
import { ready } from './readiness.js';

// The strict completion gate cannot be asked to validate an early, easy entry stage.
export function completionGate(root, changeId, { stage = 'review', workflowId } = {}) {
  if (typeof changeId !== 'string' || !SLUG.test(changeId) || changeId === 'archive') throw new HarnessError('Invalid change ID');
  if (!['review', 'deliver'].includes(stage)) throw new HarnessError('Completion gate accepts review or deliver only');
  if (workflowId !== undefined && workflowId !== 'spec-to-code') throw new HarnessError('Completion gate supports spec-to-code only');
  // QUICK tasks need only their named, approved acceptance/check plan. Existing
  // OpenSpec changes automatically get the full workflow; no flag disables it.
  const full = workflowId || stat(path.dirname(safe(root, 'openspec/changes/' + changeId + '/.probe')));
  if (!full) return { ...verificationGate(root, changeId), stage, workflow: null };
  try {
    const result = ready(root, changeId, stage, 'spec-to-code');
    const execution = result.verification;
    if (!execution) throw new HarnessError('Installed workflow lacks strict verification; review and apply the harness update.');
    const problems = new Set([...execution.problems, ...result.problems]);
    const needsReview = stage === 'review' && result.status === 'ready' && !result.review_completed;
    if (needsReview) problems.add('A reviewer must review the change and record a review approval for the current review_ref.');
    const status = execution.status !== 'PASSED' ? execution.status : problems.size ? 'BLOCKED' : 'PASSED';
    return { ...execution, status, completion_allowed: status === 'PASSED', stage, workflow: result.workflow,
      next_action: needsReview ? 'RECORD_REVIEW' : execution.status === 'PASSED' && status === 'BLOCKED' ? 'RESOLVE_PREREQUISITES' : execution.next_action,
      problems: [...problems], prerequisites: result.prerequisites };
  } catch (e) {
    return { status:'BLOCKED', change_id:changeId, completion_allowed:false, executed:false, stage,
      workflow:'spec-to-code', next_action:'RESOLVE_PREREQUISITES', problems:[e instanceof HarnessError ? e.message : 'Could not verify workflow state.'] };
  }
}
