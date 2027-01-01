# Design and impact

The host selects relevant context and defines acceptance criteria. The harness executes explicitly approved project checks, records source-bound results, returns actionable feedback, and derives a strict completion verdict. The host repairs and re-verifies; checkpoint recovery exposes whether prior verification remains applicable. Keep execution outside init/update. Reports are local evidence, not signed attestation or proof of host compliance. No model endpoint, extra database, or automatic dependency install.

| Area | Status | Evidence or reason |
| --- | --- | --- |
| core | done | Short mandatory entry + optional context; recovery capsule preserves scoped execution references |
| adapter | not-applicable | Reuse environment commands; no adapter schema, assets or registry changes |
| capability-skill | done | Existing harness-start skill and workflow routing simplified; no new roles or skills |
| cli-config | done | Opt-in plan/approval/run/gate; existing seeds retained, local attempt history ignored by Git; npm and wheel-installed execution passed |
| workflow | done | Cumulative enforced prerequisites, distinct entry and completion, current review signoff; QUICK without OpenSpec |
| documentation | done | English and Vietnamese README, adaptive verification, CLI, workflow, security and migration |
| verification | done | Baseline 418/418; final 456/456; deterministic 10/10; validate, release metadata, npm and Python package smoke pass; live model NOT_RUN (see evidence.json) |
| release-migration | done | Unreleased changelog, compatible advisory surface and project-owned policy; version unchanged, no merge/tag/publish |

Evidence: [executed test summary](evidence.json). The test tree precedes this evidence-only change. Context bytes are an entry-guidance fixture measurement, not measured model tokens. The 10 scenarios use authored reference repairs and real processes; they do not prove increased coding-agent productivity. Native cross-platform CI remains a separate verification; local execution is Linux only. The live comparison attempt did not start a model turn and remains NOT_RUN. The current comparison driver is prepared for a later authorized trial.
