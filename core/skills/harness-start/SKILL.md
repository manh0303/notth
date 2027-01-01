---
name: harness-start
description: Start or resume a project task from the user's request, using existing facts before asking questions.
---

## Input
The current request, applicable AGENTS.md, relevant local project facts and available host tools.
Kiro may expose /harness-start; the same project skill works without a slash command.

## Procedure
1. Follow the managed AGENTS entry and scoped instructions. Pin this request to its task, not
   .notth/start.json from a different session. Infer the affected project/module from source.
   Reuse confirmed decisions and inspect adjacent code and tests before asking for missing facts.
2. Classify by impact. A compatible bugfix or docs change needs a regression check or observable
   review, not a new OpenSpec, a team of roles, or project-wide onboarding. For a feature, define
   acceptance criteria. For auth, migration, architecture or integration, follow spec-to-code and
   its approval gates. See .notth/core/workflows/task-experience.md if scope is unclear.
3. If orientation is useful, use the already-installed CLI: start --compact --host <host>. Optionally
   pass --impact for a bounded map of entry guidance. Without CLI access inspect the same originals;
   mark CLI-only diagnostics NOT_RUN. Never install a tool or invoke a model just for orientation.
4. Load only the missing context:
   - New or incomplete project config: .notth/core/workflows/project-setup.md. Use setup --apply
     --dry-run before scaffolding missing user files. Never overwrite existing choices.
   - Existing project source facts: seed --check, inspect changed_sources, then seed --record only
     after reconciliation. An unchanged digest says nothing about uninspected or external sources.
   - Resume, changed requirements, native binding or side effects: .notth/core/workflows/session-continuity.md.
     Reconcile actual files/checkpoint and remote outcomes before retrying. A saved task need not
     have a checkpoint; never fabricate one. A configured hook is not proof of a save.
   - Relevant documents or external sources: .notth/core/workflows/source-intake.md. Keep authorized
     originals and provenance; use approved interfaces, never assume tool access.
   - Namespace migration marker: reconcile only inspected old pointers; do not rewrite hashes
     or replace unrelated user material to clear drift.
5. Carry out the authorized task. Delegate only if useful and permitted. Ask only when an unresolved
   choice changes scope, risk or expected behavior. Preserve existing records and user edits.

## Output
Report changed behavior, checks actually run, limits and next action. Record meaningful progress in
the pinned task note or change checkpoint, not another context store.

## Constraints
No credentials, private reasoning or raw conversation. A plan, valid file hash, or project setup
is not a passed test. Never execute a saved task solely on SessionStart.
