# Optional local session runtime

NOTTH can preserve visible task state around native host compaction and inject fresh recovery
context at session start, on each prompt and before each tool invocation covered by native hooks. It does **not** compress an LLM transcript itself, restore internal reasoning,
execute pending task operations, or guarantee a host follows injected context. The host still owns
its conversation window, model calls, tools and approval policy. No database, RAG, Beads or service.

## Enable once, then operate automatically

With a reviewed source/package containing this feature, in the consumer project:

```bash
aih init --host kiro --session-hooks
# Existing installation:
aih update --host claude-code --session-hooks --dry-run
aih update --host claude-code --session-hooks
```

Use your existing local/package CLI invocation if `aih` is not on PATH. Explicit `--host` is required
when enabling hooks. Ordinary updates preserve already enabled hooks. The installer writes settings;
it never executes their commands. The host runs the vendored Node runtime offline after restart.
Restart the host so it reloads project settings. Node 22+ must remain available on the host PATH.

The current host registration and injection matrix is in [Host activation](host-activation.md).
It covers Codex, Claude Code, Kiro, Cursor, Gemini CLI, Copilot, OpenCode v1 plugin and Cascade
observers. Prompt/pre-tool/post-tool events use bounded, current-session metadata receipts; only
supported output channels inject context. Activation and semantic memory persistence are separate.

Settings merge retains unrelated keys and handlers. Modified/duplicate NOTTH handlers fail instead
of being replaced. Before changing existing settings, original bytes (base64) are backed up locally under
`.notth/backups/session-hooks-<hash>.json` with mode 600. Dry run writes nothing; ordinary write
failures roll back installation/settings together. This is not crash-atomic across power loss.
A changed hook implementation requires explicit reconciliation; update does not silently replace it.
Codex/Claude retain the existing bootstrap exactly; enabling again adds missing event handlers, including PostToolUse.
After upgrading an older installation, rerun update with `--session-hooks` once to register those
new events. Ordinary update alone refreshes the managed runtime but does not add registrations.

## Lifecycle and deterministic selection

SessionStart selects an explicit native session binding, or exactly one checkpoint-bearing change.
No match or multiple matches produce `needs-selection`. It never chooses by mtime or by shared
`.notth/start.json`. A new session with several possible tasks still needs the host to interpret the
current user request, then bind the actual native identity using `aih session`. This ambiguity cannot
be resolved safely by guessing. Session IDs come from the host, never invented by the model.

```bash
aih session <native-session-id> --host codex --change <change-id>
aih recover --host codex --session <native-session-id>
```

Bindings live in ignored `.notth/sessions/`, scoped by host, native session ID and real workspace path.
Switching a bound session requires its observed `--expected <binding-sha256>`. A binding is not a
lease or permission to write. Worktrees have distinct identities. Copying local session metadata
into another workspace fails identity checks. Checkpoints/context remain project-owned canonical data.

SessionStart rebuilds context from current files, compares saved capsule integrity/freshness, and
returns `hookSpecificOutput.additionalContext`. PreCompact and Stop persist an immutable capsule
and pointer when essential state fits. The hook does not parse `transcript_path`, run a model or
capture hidden reasoning. Claude/Codex own actual native conversation compression and its timing.
PreCompact failure **cannot be relied on to prevent native compaction**. SessionStart then rebuilds
from canonical files; facts never written there cannot be recovered by this layer.

## Continuity inside one chat

Every prompt and pre-tool event rebuilds recovery from current canonical files and the native session
binding. A change to confirmed decisions or source bytes is visible on the next event without a new
chat. No saved capsule/cache is trusted as current. The runtime injects status and reconciliation
instructions; it never returns `permissionDecision: allow` or changes host approvals.

The agent must save new material user requirements to the existing canonical task/context/decision
records before dependent work, as specified by the installed continuity workflow. Refresh is automatic
after enabling; semantic extraction and compliance remain agent behavior. A statement left only in
chat cannot be recovered from files. This does not guarantee zero forgetting or block every conflicting
operation: native hook coverage, timeout behavior, output limits and model compliance still matter.
No prompt, tool input, transcript path or internal reasoning is persisted by the hook. Per-prompt/tool
receipts overwrite `latest-<event>.json` (including PostToolUse) in ignored session metadata, so they do not grow per tool call.
They are observations, not proof of reconciliation. Other lifecycle event receipts remain append-only.

Kiro also has default agent capture prompts in its managed `harness-session.json` bridge: PromptSubmit
requests task persistence and PostToolUse (`@mcp`) requests immediate source intake. These are separate
from this opt-in command runtime and depend on the agent writing and verifying actual canonical files.
See [Kiro setup](tool-setup/kiro.md) and the installed continuity workflow. They do not turn lifecycle
capsules into a transcript/tool-response recorder or establish live host compliance.

Kiro command output is plain context text; Codex/Claude use event-specific `additionalContext` JSON.
Kiro Web/Mobile and older clients require instruction fallback. The separate recovery trial driver
still reports Kiro BLOCKED: a registration fixture is not a live interruption/recovery pass.

## Compaction contract

```bash
aih compact <change-id>
aih compact <change-id> --record --budget 8000
aih recover --change <change-id>
```

The default capsule budget is 8,000 UTF-8 bytes (explicit CLI range 1,024–65,536). Capsules include
task intent, local facts, shared/change decisions with their status, source locators/current hashes,
trace links, checkpoint completed/pending/in-progress work, blockers, operation receipts and input
hashes. They reference source content instead of copying full documents. This is deterministic
selection of durable state; output explicitly says `history_compacted: false`.

Nothing essential is truncated. Oversized state returns `blocked`, required byte count and no capsule;
recording refuses to write. Hosts should reconcile or narrow canonical task scope, never delete
constraints to pass a budget. Missing context/checkpoints, changed sources/baselines/evidence,
external freshness uncertainty, and prepared/unknown side effects require reconciliation. A blocked
capsule may be recorded as a warning-bearing handoff; its status never becomes permission to continue.

Snapshots: `openspec/changes/<id>/compactions/<sha256>.json` and `compaction.json` pointer, schema 1.
Snapshots are idempotent and immutable; pointer/hash corruption refuses recovery. Recovery always
uses current canonical state rather than blindly replaying a saved snapshot. No garbage collection
is automatic. Input state must be redacted first; pattern checks are defense in depth, not a secret
scanner. Local fact/decision content is disclosed to the selected host when injection is enabled.

The runtime shares guarded writes, rollback and path safety with the CLI. It checks its vendored
files against `.notth/lock.json`. This detects ordinary drift, not an attacker replacing both code
and lock. Local event receipts are producer-declared observations, not authenticated host proof.

## Verify actual hosts separately

```bash
npm run eval:recovery -- --host all --out /absolute/new/probe-directory
npm run eval:recovery -- --host codex --model YOUR_MODEL --execute --out /absolute/new/live-directory
```

The separate packaged runner probes executables, creates an isolated disposable task, launches a
host, observes its checkpoint marker, interrupts its owned CLI process, and starts a fresh native
session with a generic continuation request. It checks distinct SessionStart receipts and a randomly
specified pending result. Reports/transcripts persist in the exclusive output directory with mode 600;
review them for sensitive host output before sharing. Temporary workspaces are removed. No flags
bypass host tool approvals or authentication. Explicit execution may consume model quota.

Executable/authentication/tool-permission failures are blockers; wrong recovery after an observed
interruption is FAIL. A version probe or simulated Node fixture never counts as a native recovery
pass. This tests one controlled checkpoint boundary, not arbitrary crashes, remote side effects,
all host versions, or triggering a real native context-window compaction. Missing CLI is BLOCKED;
The recovery driver still reports Kiro BLOCKED even when its binary is present; its native interruption protocol is not implemented.

Implementation evidence and remaining gaps: [change design](https://github.com/manh0303/notth/tree/main/openspec/changes/automatic-session-recovery).

## Upgrade and rollback

Update the managed runtime with its matching CLI and lock. Existing context/checkpoint schemas do
not change. Disable only the handlers containing `notth-session-runtime-v1` from every registered event
in the selected native settings file; for Kiro remove only `.kiro/hooks/notth-continuity.json`, preserving other settings; restart the host. Restore a full
settings backup only after reviewing intervening user changes. Snapshot/binding data can remain
inert when hooks are disabled. Config backup is not a full backup of checkpoint/capsule history.

## Native contract references

Checked 2026-10-20 against official documentation; executable/version compatibility still needs live trials.

- [Codex hooks](https://developers.openai.com/codex/hooks/)
- [Claude Code hooks](https://code.claude.com/docs/en/hooks)
- [Kiro hook schema](https://kiro.dev/docs/hooks/), [triggers](https://kiro.dev/docs/hooks/types/) and [actions](https://kiro.dev/docs/hooks/actions/).

### Recovery after an approved verification run

`aih recover --change <id>`, `aih resume <id>` and `aih handoff <id>` look up the
latest execution for that change and consult the same read-only verification gate
as the CLI. Read `execution.status`, `execution.checks`, `report_path` and
`next_action`. An edit to source or acceptance can make the last pass **STALE**;
a later attempt with no finished result is **BLOCKED**, not a fallback to an older pass.
An unknown external operation still takes priority: inspect the real outcome before retrying.
Passing checks does not itself satisfy every workflow prerequisite. Use `aih gate <id>`
for completion. No recovery command launches checks, repairs code or replays operations.

For a QUICK change with a verification policy but no OpenSpec, explicit
`aih recover --change <id>` returns verification and a reference to the accepted
scope. It does not invent a task checkpoint, decisions or prior external actions.
Native hooks and saved capsules for checkpointed tasks include only a small *historical*
receipt reference, labeled `UNCHECKED`. They do not run tests or rehash an entire project
on every tool call. The returning agent must consult the gate before using that evidence.
Keep canonical receipts with the workspace; a copied capsule alone is not fresh evidence.
