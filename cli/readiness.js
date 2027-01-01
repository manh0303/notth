import fs from 'node:fs';
import path from 'node:path';
import { safe, stat, SLUG, isObject, HarnessError, readJson } from './files.js';
import { readConfig } from './project-config.js';
import { artifactImpact } from './artifacts.js';
import { loadWorkflow, readApprovals, prerequisiteStages } from './workflow.js';

import { verificationGate } from './execution-gate.js';

const text = s => typeof s === 'string' && s.trim().length > 0;
const draft = s => /\b(?:TODO|TBD|FIXME)\b|\{\{[^}]+\}\}/i.test(s);
const evidenceText = s => text(s) && !draft(s);
function prose(body) {
  let fence = null;
  return body.split(/\r?\n/).map(line => {
    const start = line.match(/^\s{0,3}([`~])\1{2,}/);
    if (start) {
      if (!fence) fence = { char: start[1], length: start[0].trim().length };
      else if (start[1] === fence.char && start[0].trim().length >= fence.length &&
        line.slice(start[0].length).trim() === '') fence = null;
      return '';
    }
    return fence ? '' : line;
  }).join('\n');
}
function structuralReady(root, id, stage = 'implement', checks) {
  const has = name => !checks || checks.includes(name);
  if (!SLUG.test(id) || id === 'archive') throw new HarnessError('Invalid change ID');

  const base = 'openspec/changes/' + id;
  const problems = [], documents = new Map();
  const read = relative => {
    const name = base + '/' + relative, p = safe(root, name), info = stat(p);
    if (!info) { problems.push('Missing ' + relative); return; }
    if (info.size > 1024 * 1024) throw new HarnessError('Change document exceeds 1 MiB');
    const body = fs.readFileSync(p, 'utf8');
    if (!body.trim()) problems.push('Empty ' + relative);
    const content = prose(body);
    if (draft(content)) problems.push('Draft placeholders in ' + relative);
    documents.set(relative, content);
  };
  if (has('spec-structure')) for (const name of ['proposal.md', 'design.md']) read(name);
  if (has('spec-structure') || has('tasks-present') || has('tasks-complete')) read('tasks.md');
  if (has('spec-structure')) {
    // safe() validates parent segments using a file leaf; do not traverse symlinked folders.
    safe(root, base + '/specs/probe.md');
    const specsRoot = path.join(root, base, 'specs');
    let count = 0;
    const visit = (folder, relative, depth = 0) => {
      if (depth > 12) throw new HarnessError('Spec directory nesting exceeds limit');
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) throw new HarnessError('Symlink in change specs');
        if (entry.isDirectory()) visit(path.join(folder, entry.name), relative + '/' + entry.name, depth + 1);
        else if (entry.isFile() && entry.name.endsWith('.md')) {
          if (++count > 100) throw new HarnessError('Too many spec documents');
          const name = relative + '/' + entry.name;
          read(name);
          const body = documents.get(name) || '';
          if (!/^### Requirement:/m.test(body) || !/^#### Scenario:/m.test(body) ||
              !/\bWHEN\b/.test(body) || !/\bTHEN\b/.test(body)) problems.push('Missing requirement/scenario structure in ' + name);
        }
      }
    };
    if (fs.existsSync(specsRoot)) visit(specsRoot, 'specs');
    if (!count) problems.push('Missing delta specs');
  }
  if (has('decisions-resolved')) {
    const decisions = readConfig(root, base + '/decisions.json');
    if (!isObject(decisions) || decisions.schema_version !== 1 || typeof decisions.reviewed !== 'boolean' ||
        !Array.isArray(decisions.decisions)) problems.push('Missing/invalid decisions.json; copy the installed template for legacy changes');
    else {
      if (!decisions.reviewed) problems.push('Consequential ambiguity review is not recorded');
      const ids = new Set();
      for (const row of decisions.decisions) {
        if (!isObject(row) || !text(row.id) || ids.has(row.id) || !text(row.question) ||
            !['open', 'resolved'].includes(row.status)) { problems.push('Invalid/duplicate decision record'); continue; }
        ids.add(row.id);
        if (row.status === 'open') problems.push('Unresolved decision: ' + row.id);
        else if (!evidenceText(row.answer) || !evidenceText(row.source)) problems.push('Decision needs answer and source: ' + row.id);
      }
    }
  }
  let postMergeLevel = null, taskCount = 0, pending = 0;
  for (const line of (documents.get('tasks.md') || '').split('\n')) {
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      if (postMergeLevel !== null && heading[1].length <= postMergeLevel) postMergeLevel = null;
      if (/^(?:\d+\.?\s+)?After merge$/i.test(heading[2])) postMergeLevel = heading[1].length;
    }
    const task = line.match(/^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]/);
    if (task && postMergeLevel === null) { taskCount++; if (task[1] === ' ') pending++; }
  }
  if ((has('tasks-present') || has('tasks-complete')) && !taskCount) problems.push('Missing pre-merge task checklist');
  if ((checks ? has('tasks-complete') : stage === 'review') && pending) problems.push('Incomplete pre-merge tasks: ' + pending);

  const skipped = [];
  if (checks ? has('verification-evidence') : stage === 'review') {
    const verification = readConfig(root, base + '/verification.json');
    if (!isObject(verification) || verification.schema_version !== 1 || !Array.isArray(verification.checks) ||
        !verification.checks.length) problems.push('Missing verification evidence');
    else {
      const names = new Set();
      let passed = 0;
      for (const item of verification.checks) {
        if (!isObject(item) || !text(item.name) || names.has(item.name) ||
            !['passed', 'failed', 'skipped'].includes(item.status)) { problems.push('Invalid/duplicate verification record'); continue; }
        names.add(item.name);
        if (item.status === 'skipped') {
          if (!evidenceText(item.reason)) problems.push('Skipped check needs reason: ' + item.name);
          skipped.push({ name: item.name, reason: item.reason || '' });
        } else {
          if (!evidenceText(item.evidence)) problems.push('Check needs evidence: ' + item.name);
          if (item.status === 'failed') problems.push('Failed check: ' + item.name);
          else passed++;
        }
      }
      if (!passed) problems.push('No completed passing check or manual review recorded');
    }
  }
  if (has('artifact-impact')) problems.push(...artifactImpact(root, base, stage === 'implement' ? 'implement' : 'review'));
  return { status: problems.length ? 'blocked' : 'ready', change: id, stage, problems,
    tasks: { pre_merge: taskCount, pending }, skipped_checks: skipped, executed: false,
    next_steps: problems.length ? ['Resolve reported gaps; ask the user about unresolved consequential decisions.']
      : [stage === 'implement' ? 'Implement the agreed slice within existing authorization.'
        : 'Review actual evidence and the diff before creating a PR.'],
    note: 'Structural readiness only, not business approval, OpenSpec validation or proof of truthful test evidence.' };
}

export function ready(root, id, stage = 'implement', workflowId) {
  if (!SLUG.test(id) || id === 'archive') throw new HarnessError('Invalid change ID');
  // Snapshot-less legacy use keeps working. Installed legacy stages validate the new declaration,
  // but do not retroactively add approvals to previously supported structural gates.
  const legacy = workflowId === undefined && ['implement', 'review'].includes(stage);
  const lockPath = safe(root, '.notth/lock.json'), lock = stat(lockPath) ? readJson(lockPath) : null;
  const source = path.join(root, '.notth');
  if (legacy) {
    if (stat(safe(source, 'core/workflows/spec-to-code.workflow.json'))) loadWorkflow(source, 'spec-to-code', lock?.capabilities ?? []);
    const current = stage === 'review' && (stat(safe(root, '.notth/verification-policy.json')) ||
      stat(path.dirname(safe(root, '.notth/runs/' + id + '/.probe'))));
    if (!current) return { ...structuralReady(root, id, stage), mode: 'advisory', completion_allowed: false };
    const execution = verificationGate(root, id);
    const result = structuralReady(root, id, stage, ['spec-structure', 'decisions-resolved', 'tasks-complete', 'artifact-impact']);
    result.problems.push(...execution.problems);
    result.status = result.problems.length ? 'blocked' : 'ready';
    result.next_steps = [result.status === 'blocked' ? 'Resolve structural problems and recheck verification.' : 'Enter review; use gate to check completion eligibility.'];
    return { ...result, mode: 'entry', verification: execution, completion_allowed: false };
  }
  const workflow = loadWorkflow(source, workflowId ?? 'spec-to-code', lock?.capabilities ?? []);
  const selected = workflow.stages.find(s => s.id === stage);
  if (!selected) throw new HarnessError('Invalid readiness stage: ' + stage);
  const ancestors = prerequisiteStages(workflow, selected.id), stages = [...ancestors, selected];
  const checks = [...new Set(stages.flatMap(s => s.entry_gate?.deterministic ?? []))];
  const strict = workflow.id === 'spec-to-code' && ['review','deliver','archive'].includes(stage);
  // In the enforced workflow, evidence comes from an actual run, never verification.json.
  const result = structuralReady(root, id, stage, strict ? checks.filter(c => c !== 'verification-evidence') : checks);
  result.prerequisites = ancestors.map(s => s.id);
  result.mode = 'entry'; result.completion_allowed = false;
  if (strict) {
    result.verification = verificationGate(root, id);
    result.problems.push(...result.verification.problems);
    if (workflow.stages.find(s => s.id === 'review')?.approval?.role !== 'reviewer' ||
        workflow.stages.find(s => s.id === 'deliver')?.entry_gate?.approval_from !== 'review')
      result.problems.push('Installed workflow predates strict delivery: review and apply the harness update.');
  }
  const approvals = readApprovals(root, 'openspec/changes/' + id, workflow);
  if (strict && selected.id === 'review') result.review_completed = Boolean(result.verification.review_ref &&
    approvals.some(a => a.stage === 'review' && a.role === selected.approval?.role && a.source_ref === result.verification.review_ref));
  for (const from of new Set([...ancestors.filter(s => s.approval).map(s => s.id),
    ...stages.map(s => s.entry_gate?.approval_from).filter(Boolean)])) {
    const record = approvals.find(a => a.stage === from && a.role === workflow.stages.find(s => s.id === from).approval.role);
    if (!record) result.problems.push('Missing recorded approval from ' + from);
    else if (strict && from === 'review' && record.source_ref !== result.verification.review_ref)
      result.problems.push('Review approval is not bound to the current passing verification run.');
  }
  if (checks.includes('outputs-present')) {
    for (const file of workflow.stages.flatMap(s => s.outputs ?? [])) {
      const relative = workflow.id === 'spec-to-code' ? 'openspec/changes/' + id + '/' + file : file;
      const info = stat(safe(root, relative));
      if (!info || !info.size) result.problems.push('Missing/empty output: ' + relative);
    }
  }
  result.status = result.problems.length ? 'blocked' : 'ready';
  result.next_steps = result.problems.length ? ['Resolve reported entry-gate gaps before entering this stage.']
    : ['Enter ' + selected.id + ' with owner ' + selected.owner + '; follow the matching Markdown procedure.',
       ...(selected.approval ? ['Record actual external ' + selected.approval.role + ' review before completing this stage.'] : [])];
  result.workflow = workflow.id; result.owner = selected.owner; result.approval_required = selected.approval ?? null;
  result.note += ' Recorded approvals are declarations only: identity, authority, freshness and semantic truth are not authenticated. Entry readiness does not complete a stage or authorize its outputs.';
  return result;
}
