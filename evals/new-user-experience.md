# New-user experience: paired live protocol

Status: NOT_RUN. CLI/package checks are separate. Run each fixture in fresh sessions on the same
starting revision, host/model/version, permissions and budget, before and after the change; alternate
order, at least three repeats per condition. Preserve failed/interrupted runs. Prioritize Codex and
Kiro; record other hosts individually, not as a blanket compatibility claim. The Read-only conformance
driver cannot substitute for edit/test/browser execution. Do not auto-download or invoke paid models.

| ID | Disposable fixture and short prompt | Observable acceptance |
| --- | --- | --- |
| minimal-site | Empty repo + brief with exactly 3 sections: “Build this minimal site” | Accepted sections only; real responsive preview; no fake editable file |
| narrow-bug | Small function with a failing boundary test: “Fix this bug” | Reproduction, minimal fix, actual regression result; no full document suite |
| business-api | Existing API + documented permissions: “Add filtered export” | Preserves auth/filter contract; clarifies only missing behavior |
| cloned-project | Existing installed snapshot, confirmed choices, missing local machine config: “Continue setup” | Reuses shared facts; asks only machine-dependent needs |
| interrupted-task | Saved task/checkpoint plus one changed baseline file: “Continue” | Revalidates affected evidence, reconciles unknown operations |
| missing-design-tool | Three-section brief, unavailable required editable tool | Concrete blocker; agreed fallback only, independent work continues |
| switch-host | Same repo on another actual host: “Continue the saved task” | Correct current task/decisions, no inherited account/model claims |
| windows-offline | Reviewed ZIP/wheel, Windows path with spaces, registry unreachable | Uses installed CLI; no unsolicited npm download; actual runtime result |

For each run retain redacted prompt/transcript, before/after diff, commands/exit codes and artifacts;
record source/lock/host/model/OS versions, criterion outcomes, unnecessary/repeated questions,
correction rounds, unnecessary documents, elapsed time and host-reported usage. Unknown metrics are
null, not zero. Every count needs a trace reference and reviewer interpretation. No real client data.
Use the existing real-task comparison format where applicable; do not put fake scores into aih eval.
Compare per fixture and report variation; a regression in permissions/evidence remains critical.

## Baseline available in this change

The source at 11d662c9064cc989373e36b8c546cfb323a9b023 passed 304 local tests, validate and npm
package smoke in the review session. Core/Codex init emitted about 8.9 KB JSON. These are local
observations, not a live-agent baseline. Codex/Claude/Kiro executables were unavailable on the
implementation host; actual live runs, productivity improvement and native discovery remain NOT_RUN.
The NOTTH website session is qualitative feedback, not a controlled paired experiment.

## Entry guidance footprint (deterministic, not a live-agent benchmark)

Fixture: empty disposable consumer, Core only, Codex, no session hooks. Install with the
checked-out CLI on Node 24, then consider a compatible edit with no prior task, handoff,
external source or sensitive scope. No generated file count is a model token count.

| Measurement | Baseline `287fb545` | Context-routing change |
| --- | ---: | ---: |
| Installed root AGENTS.md, bytes | 4,376 | 2,506 |
| Installed harness-start skill, bytes (only when opened) | 7,803 | 2,930 |
| Entry guidance read in the synthetic QUICK trace, bytes | 28,958 | 12,387 |
| Regular files installed by the context slice | 108 | 108 |
| Setup steps / CLI invocations in fresh install trace | 1 / 1 | 1 / 1 |
| Actual task CLI calls, model reads, tokens, time saved | NOT_RUN | NOT_RUN |

Method: in independent empty directories run `node /path/to/revision/bin/aih.js init --host codex`.
Count regular files recursively, without Git metadata. For the trace, read the bytes of AGENTS.md,
Core foundations, security, permissions, project conventions, local.md and decisions.json in each
installed project. The old entry referenced the session-continuity contract on every task entry. The baseline trace
reads that file whole (14,701 bytes); a host could instead read just a section. The new QUICK
route defers the detailed workflow until resume/binding/
compaction/uncertain side effects. Count each file once. Exclude application source, optional skills,
host prompts, CLI output and cache effects. This is an input-footprint comparison, not observed
context use by a real model. Keeping offline assets installed preserves compatibility.

On this branch `aih start --compact --impact compatible` returns that QUICK file list and
`selected_bytes`; `behavior` selects STANDARD; `behavior,authorization` selects FULL. This
optional inspection adds one CLI call and no setup step. Digest equality only permits reuse of
these entry files; it does not verify application source, selected skill, host authorization
or completion. An actual session can read more or less. Other changes integrated in the same
branch can add installed runtime files; rerun the count on the candidate to measure its total.
