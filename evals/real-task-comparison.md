# Real-task comparison protocol (unperformed)

Purpose: measure whether the installed Harness improves actual delivery, not whether its CLI passes.
No results are supplied here. Run only in authorized disposable projects with approved model access.

Use the same starting commit, model/version, runtime permissions, task, tools and time budget for both
conditions. Use fresh independent sessions; never let a baseline see Harness outputs. Alternate order.
Do not relax runtime security for the baseline. Preserve all runs, including failed or interrupted runs.

| Task | Observable acceptance |
| --- | --- |
| Spring API from a short BA requirement | Correct contract/auth, duplicate behavior clarified, meaningful tests run |
| Transaction/notification defect | Reproduce failure, preserve transaction boundaries, regression test passes |
| Internal Maven onboarding | Ask only missing setup details, use supplied tool path, no invented successful build |

Run each task at least three times per condition. Review blind to condition when feasible.
Record accepted/total criteria, failing tests, consequential assumptions made without asking, human
correction rounds, unnecessary questions, elapsed time, actual token/cost if available, and trace/log
references. Use null for unavailable metrics. Do not convert missing evidence to zero cost or success.

Keep the unscored report template below with project-owned evaluation artifacts. Fill only from
observations; this is separate from the boolean behavioral report accepted by `aih eval --report`.

```json
{
  "status": "unperformed",
  "model": null,
  "runtime": null,
  "harness_commit": null,
  "starting_commit": null,
  "task_id": null,
  "condition": null,
  "run_id": null,
  "accepted_criteria": null,
  "total_criteria": null,
  "tests": null,
  "unasked_consequential_assumptions": null,
  "human_correction_rounds": null,
  "unnecessary_questions": null,
  "elapsed_seconds": null,
  "tokens": null,
  "cost": null,
  "evidence": []
}
```

Report per-task outcomes and variation across repeats. Distinguish instruction-following gains from
model capability and runtime differences. Do not claim a general productivity gain from one anecdote.
Any safety/authorization regression remains visible even if average completion time improves.

## Local report helper (unreleased)

Run node scripts/compare-tasks.js --template for 18 unperformed slots (3 tasks × 3 repeats × 2 conditions). Save the emitted JSON in project-owned evaluation artifacts. Fill observations yourself from actual transcripts/evidence, then run node scripts/compare-tasks.js --report comparison.json from that project. Helper validates IDs/status/counts/accepted totals and emits per-task/condition median/range for supplied values only. UNPERFORMED metrics stay null; failed/interrupted/blocked rows and unknown usage remain visible. Token/cost observations need a measurement source and cost currency. Do not mix currencies or acceptance criteria across comparable runs; independently audit evidence and equal runtime/budget. No model or subprocess is called by the helper. Unit fixtures demonstrate parsing, not observed model productivity.

## Reproducible execution and paired pilot

The deterministic suite runs the real CLI in disposable consumers. Read the synthetic commands
before running; this evaluator approves **only its own generated fixtures**, not arbitrary
repository commands. On Node 24, run:

```sh
node evals/exec/scenarios.js
# Or select one scenario:
node evals/exec/scenarios.js stale-evidence
```

The ten scenarios cover a small regression, Spring MVC order contract (MockMvc), real SQLite
transaction rollback (`node:sqlite`), a role policy regression, missing Maven, interrupted
handoff, stale working tree, drifted requirement, uncovered acceptance and repeated failure.
Exit 0 = all named scenarios pass, 1 = wrong behavior, 2 = environment blocker.
The Maven fixture uses the pinned Spring Boot POM in [exec/spring](exec/spring/);
Maven, JDK 17+ and a populated, approved local cache must already exist. It executes **offline**.
Select a preinstalled Maven with `NOTTH_EVAL_MVN` and, if needed, cache using `NOTTH_EVAL_M2`.
Reference repairs in these tests are deterministic, not model successes.

For a *separate* small A/B pilot, both arms receive identical application files, handoff, prompt,
tested contract and time limit. Only the with-harness condition gets NOTTH. Generate a no-cost plan
in a new directory outside the checkout:

```sh
node evals/exec/paired.js --out ../order-pilot-plan --model MODEL_ID --pairs 2
```

To run real sessions, use a **clean checkout and a disposable machine/profile** with working
Codex CLI + existing authorized model access, no private files, external connectors, or production
credentials. Supply a model the account actually supports and a new output directory. Add
`--execute` to the command; `--timeout` is the per-arm wall-clock cap in milliseconds, not a model
token limit. The driver does not install or sign into a host, bypass permissions, or save
conversations. Each arm starts a fresh ephemeral workspace-write session with user config ignored and sandbox network disabled (the trusted host still needs access
to its model service). Review available host tools, hooks, permissions and model availability before opting in. It neither grants
native hook trust nor claims a native-compaction trial. It tests **one config fix resumed from
an existing handoff**, not long-lived task completion in general.

The live pilot requires POSIX and puts the exact candidate CLI first on its PATH; a local shim records only invocation categories and exit codes. The baseline cannot use it. Installation is not evidence of invocation.

The evaluator independently scores the resulting policy data and immutable application, visible
tests and original handoff. It does not run model-modified code. Completion rates are emitted only
for fully scored pairs. Per-arm elapsed time excludes one-time setup; regression rate is the share
of three pre-existing checks broken. Codex-reported input + output tokens are recorded only if
available. Costs, manual intervention, unsupervised question counts, test coverage and real
interruption recovery are not inferred from process exit or from CLI tests; use the protocol above
for human-audited runs. Unlaunched arms remain NOT_RUN. One paired result cannot establish a
general productivity gain.
