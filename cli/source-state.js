import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { HarnessError, SLUG } from './files.js';

// Conservative project scope, not just git HEAD/diff. Never persist file contents. These
// paths are not inputs: changes to toolchains, ignored dependencies, generated outputs,
// external services or OS environment require a fresh run on the intended environment.
// Project-local configuration (including .env files) contributes only to the aggregate hash.
const generated = new Set(['node_modules', '.venv', '.gradle', '.pytest_cache', '__pycache__', '.next', '.mypy_cache', '.ruff_cache']);
const outputs = {
  target: ['pom.xml', 'Cargo.toml'],
  build: ['build.gradle', 'build.gradle.kts', 'package.json', 'pyproject.toml'],
  dist: ['package.json', 'pyproject.toml'],
  coverage: ['package.json']
};
const local = new Set(['.notth/runs', '.notth/sessions', '.notth/backups',
  '.notth-install.lock', '.harness-install.lock']);
function ignored(dir, rel, name, isDir) {
  if (name === '.git' || (isDir && generated.has(name)) || local.has(rel)) return true;
  if (isDir && Object.hasOwn(outputs, name) && outputs[name].some(marker => fs.existsSync(path.join(dir, marker)))) return true;
  return /^openspec\/changes\/[^/]+\/(?:approvals\.json|checkpoint\.json|compaction\.json|compactions|context-history)$/.test(rel);
}
export function sourceSnapshot(root, id) {
  if (typeof id !== 'string' || !SLUG.test(id) || id === 'archive') throw new HarnessError('Invalid change ID');
  if (!fs.lstatSync(root).isDirectory()) throw new HarnessError('Source root must be a real directory');
  const hash = createHash('sha256').update('notth-project-source-v1\0' + id + '\0');
  let files = 0, bytes = 0, entries = 0;
  function visit(parent, depth) {
    if (depth > 64) throw new HarnessError('Project source exceeds nesting limit');
    const dir = parent ? path.join(root, parent) : root;
    for (const name of fs.readdirSync(dir).sort()) {
      if (++entries > 100000) throw new HarnessError('Project source exceeds 100000 entries');
      const rel = parent ? parent + '/' + name : name, item = path.join(dir, name);
      const info = fs.lstatSync(item);
      if (ignored(dir, rel, name, info.isDirectory())) continue;
      if (info.isDirectory()) { visit(rel, depth + 1); continue; }
      if (!info.isFile()) throw new HarnessError('Source scope contains a symlink or special file; use a real, disposable checkout');
      if (info.size > 32 * 1024 * 1024 || (bytes += info.size) > 256 * 1024 * 1024 || ++files > 20000)
        throw new HarnessError('Project source exceeds fingerprint limits (32 MiB/file, 256 MiB total, 20000 files)');
      const fd = fs.openSync(item, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const before = fs.fstatSync(fd);
        if (!before.isFile() || before.size !== info.size || before.ino !== info.ino || before.dev !== info.dev)
          throw new HarnessError('Source changed while collecting fingerprint; retry');
        const fileHash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.min(65536, before.size));
        let used = 0;
        while (used < before.size) {
          const n = fs.readSync(fd, buffer, 0, Math.min(buffer.length, before.size - used));
          if (!n) throw new HarnessError('Source changed while collecting fingerprint; retry');
          fileHash.update(buffer.subarray(0, n)); used += n;
        }
        const after = fs.fstatSync(fd);
        if (after.size !== before.size || after.ctimeMs !== before.ctimeMs) throw new HarnessError('Source changed while collecting fingerprint; retry');
        hash.update(JSON.stringify([rel, before.mode & 0o111, fileHash.digest('hex')]) + '\n');
      } finally { fs.closeSync(fd); }
    }
  }
  visit('', 0);
  return { digest: hash.digest('hex'), files, bytes, scope: 'project-source-v1' };
}
