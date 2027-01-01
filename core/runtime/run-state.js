// Shared read-only boundary for the runner, gate and vendored recovery hooks.
// Never execute a command or trust local records as signed attestations.
import fs from 'node:fs';
import path from 'node:path';
import { safe, stat, digest, isObject, SLUG, HarnessError } from './files.js';

const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const STATUSES = new Set(['PASSED', 'FAILED', 'BLOCKED', 'NOT_RUN', 'STALE']);
const invalid = () => { throw new HarnessError('Invalid verification run history; inspect the preserved records before proceeding'); };
const time = value => typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));

export function readLatestRun(root, changeId) {
  if (typeof changeId !== 'string' || !SLUG.test(changeId) || changeId === 'archive') invalid();
  const base = '.notth/runs/' + changeId + '/', dir = path.dirname(safe(root, base + '.probe'));
  if (!stat(dir)) return null;
  // No mutable "last pass" pointer. A newer start always supersedes older results.
  const handle = fs.opendirSync(dir);
  let latest = '', count = 0;
  try {
    for (let entry; (entry = handle.readSync()) !== null;) {
      const match = /^([0-9]{8})-(started|result)\.json$/.exec(entry.name);
      if (!match || match[1] === '00000000' || !entry.isFile() || ++count > 20000) invalid();
      if (match[1] > latest) latest = match[1];
    }
  } finally { handle.closeSync(); }
  if (!latest) return null;
  function readRecord(name) {
    const p = safe(root, name), info = stat(p);
    if (!info) return null;
    if (!info.isFile() || info.size > 1024 * 1024) invalid();
    const bytes = fs.readFileSync(p);
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { invalid(); }
    if (!isObject(data) || data.schema_version !== 1 || data.change_id !== changeId || data.run_id !== latest
       || !hash(data.source_before) || !hash(data.plan_digest) || !hash(data.approval_digest)) invalid();
    return { ...data, report_sha256: digest(bytes) };
  }
  const startPath = base + latest + '-started.json', resultPath = base + latest + '-result.json';
  const start = readRecord(startPath);
  if (!start || !time(start.started_at)) invalid();
  const result = readRecord(resultPath);
  if (!result) return { ...start, source_after: null, checks: [], status: 'BLOCKED', next_action: 'INSPECT',
    completion_allowed: false, incomplete: true, report_path: startPath };
  if (!time(result.finished_at) || result.plan_digest !== start.plan_digest || result.source_before !== start.source_before || result.approval_digest !== start.approval_digest
      || !STATUSES.has(result.status) || !Array.isArray(result.checks)
      || !(hash(result.source_after) || (result.source_after === null && ['BLOCKED','STALE'].includes(result.status)))) invalid();
  return { ...result, report_path: resultPath };
}

// A capsule is not a gate. No raw output, free text, credentials, commands or absolute paths.
// Fresh source and policy are checked separately by the explicit CLI, not on every tool hook.
export function executionReference(root, changeId) {
  const run = readLatestRun(root, changeId);
  return run ? { run_id: run.run_id, report_path: run.report_path, report_sha256: run.report_sha256, recorded_status: run.status,
    freshness: 'UNCHECKED', next_action: 'RECHECK_GATE', gate: ['aih','gate',changeId] } : null;
}
