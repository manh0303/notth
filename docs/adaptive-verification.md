# Adaptive verification and TechSpec

The advisory `verify` CLI supplies a read-only metadata plan and evidence consistency checks. The separate opt-in `run verify` path executes explicitly approved local commands; it never installs missing frameworks or calls a model. Your AI host inspects scoped code/contracts, handles authorization, and repairs failures.

```sh
aih init --capabilities product
aih verify --adaptive
aih verify --report verification/report.json
aih new-doc techspec --report verification/report.json
```

Plain `aih verify` and `--scope all` retain their advisory checklist behavior. `--adaptive` and report validation require an intact snapshot; metadata discovery uses the installed CLI's registered detector. Update a reviewed bundle first. `--report` is project-relative; evidence paths are also relative to the project root, not the report directory. Existing TechSpec files are never overwritten. New drafts follow existing artifacts.json routes, including external host handoffs. No new config is needed.

## Opt-in execution and completion

Use a CLI built from this feature branch until a matching release is published. In an isolated
consumer, with Node.js 22+ and the required project toolchain already installed, a host can prepare a
small verification plan instead of an OpenSpec change for a QUICK bug fix. STANDARD/FULL changes
can use the same runner with an existing OpenSpec change and enforced workflow prerequisites.

For example, in a disposable Node project with `order.test.mjs`, add named commands to the existing
project-owned `.notth/environment.json` (preserve any existing entries):

```json
{
  "schema_version": 1,
  "tools": {"node": {"executable": "node"}},
  "files": {},
  "commands": {"unit": {"tool": "node", "args": ["--test", "order.test.mjs"]}},
  "bug_evidence": null
}
```

Create the optional project-owned `.notth/verification-policy.json` with the agreed acceptance
criterion and which checks are required to cover it:

```json
{
  "schema_version": 1,
  "changes": {
    "fix-order": {
      "acceptance": [{"id": "AC-1", "description": "Rejected orders do not change the total"}],
      "checks": [{"id": "unit", "kind": "test", "required": true,
        "criteria": ["AC-1"], "cwd": ".", "timeout_ms": 10000}]
    }
  }
}
```

The host should inspect the selected test and actual implementation, not merely declare a test
covers a requirement. Preview, review the exact executable, arguments, scope and approved test
code, then explicitly authorize the plan in the host or with the operator:

```sh
aih run verify --change fix-order --dry-run --format human
# Replace APPROVED_DIGEST with the exact digest from the reviewed preview:
aih run verify --change fix-order --approve APPROVED_DIGEST --format json
aih gate fix-order --stage review --format human
```

Dry-run does not execute. Only `run verify` with the current reviewed digest invokes the subprocess;
`gate` never runs application commands. The default unnamed scope is `quick`. The digest binds the
plan to the current local source and project, but does not authenticate user approval. If the agent
repairs code, preview again for the new source, use authorization appropriate to that plan, rerun, and
check the gate. Do not change acceptance criteria or remove tests merely to pass. Required tests must
run and show passing tests; an exit 0 with no tests or skipped tests is not sufficient. Optional
checks cannot substitute for a required application test. The host handles repair, not the runner.

Exit status `0`: approved run passed, successful plan preview, or eligible gate (distinguish the JSON
status); `1`: failure/NOT_RUN/STALE; `2`: blocked or invalid invocation. Gate is the completion decision:
a runner pass alone is not a workflow approval. Reports are kept in `.notth/runs/<change-id>/`
with a start and result record per attempt (ignored by Git by default). A newer incomplete attempt
blocks completion; historical passes never override the latest attempt. A repeated identical failure
or exhausted retry budget stops the repair loop, and missing tools/permissions/dependencies are
reported for inspection rather than installed or blindly retried. The optional integer `review_cycle`
can be advanced only after a deliberate new review of the failure and unchanged acceptance, not
as an automatic retry.

Examples of literal command declarations: `node --test`, `npm test`, `pnpm test`, `python -m pytest`,
`mvn -o test`, and `gradle --offline test`. Only supported invocation forms are accepted; build
wrappers that may download a tool and Windows `.cmd`/`.bat` launchers are blocked rather than invoked
through a shell. Prepare the dependency cache separately, with explicit authorization. The runner
reports bounded structured test counts and failure identifiers, not a complete raw log. It is not a
sandbox: a trusted command may execute its test code, scripts and plugins with caller permissions.
Use isolated fixtures, no production access, and review evidence before sharing it. Local source
fingerprints include tracked and untracked working files and project-local configuration (aggregate
digest only), but exclude known generated/dependency directories and local runtime records. They
fail closed on unsupported entries or size limits (32 MiB/file, 256 MiB total, 20,000 files). They
cannot attest installed system binaries, dependency caches, OS environment or external service state.
Timeout and cancellation stop the local process; POSIX groups are handled, but Windows descendant
process containment is not guaranteed. Use actual host/job isolation.
A matching local receipt is not independently authenticated execution or proof of semantic coverage.

For a full change, use `aih gate <id> --stage deliver`; earlier required stages and recorded review
approval matter in addition to verification. See [workflow contracts](workflow-contract.md). Native
hooks only contribute supported context/recovery events, not universal enforcement of model behavior.
When hooks are absent, the same CLI sequence is the fallback. A CI/user can require a zero exit from
the strict gate rather than accepting the host's prose claim. No model key, daemon, or additional
database is required.

## Discovery and scope

Read requirements, scoped source, architecture, framework manifests, project commands, auth/routes, API contracts, data/services, docs and actual host tools. CLI heuristics read root manifests and contract presence only; they cannot infer arbitrary business rules, monorepo subprojects, credentials, reachable databases or running services. Missing facts remain unknown. Existing frameworks take precedence; select methods proportionally rather than requiring every suite.

| Project | Applicable examples | Environment-dependent limits |
| --- | --- | --- |
| Java backend | JUnit, existing integration/API/contracts, role/state assertions | Testcontainers/database/service access |
| Next.js fullstack | Existing unit/component, API, browser journeys | Browser runner and isolated backend |
| Static calculator | Formula tests, build, accessibility | No invented API/DB suite |
| Existing requirements documents (BRD/PRD/SRS) | Requirement traceability, affected section changes | Source revision/write policy |
| State workflow | Allowed/denied transitions, state invariants, cleanup | Role fixtures and authorized service |
| Mobile / AI | Existing device E2E / versioned RAG dataset | Device or model provider/budget |

Idea-only intake first establishes canonical storage using existing setup answers or a necessary clarification. Existing requirements documents (BRD/PRD/SRS) use declared read-only/propose/write policy; write additionally needs actual host authorization and observed revision. Figma, Confluence, Jira, MCP/database and custom tools reuse dynamic integrations.json aliases. Availability stays unverified until exercised by the host.

## Machine report contract (schema 1)

Top-level fields: `schema_version`, `metadata`, nonempty `requirements` and `scenarios`. Metadata requires `run_id`, `feature`, `source_revision`, `environment`, `producer` and timezone ISO `timestamp`. Optional `usage` requires measured `source`; optional numeric `tokens`/`cost` must be nonnegative and cost needs `currency`. Omit unknown usage.

Each requirement needs unique `id`, `description`, `source`. Each scenario needs unique `id`, `status`, boolean `executed`, known requirement `references`, `method`, nonempty `preconditions`/`steps`, `fixture`, `expected`, `observed`, ISO `timestamp`, boolean `mutates`, `cleanup: {strategy,status}`, `evidence` and `assertions`. Unexecuted scenarios use BLOCKED/NOT_RUN plus `reason` and empty assertions. Executed scenarios require `execution: {tool,command,exit_code,timeout_ms,attempts,max_attempts}` and digest-checked evidence. Optional duration is nonnegative.

Evidence is `{path,sha256}` with a real local regular file, maximum 1 MiB. Assertion values are read from digest-checked JSON using RFC 6901 pointers:

```json
{"id":"approved-state","basis":"AC-1","layer":"state","operator":"equal","expected":"approved","actual":{"evidence":"verification/response.json","pointer":"/state"}}
```

Supported operators: equal, not-equal, contains, type. Layers: transport, schema, business, state, authorization, result. Assertion basis must reference the scenario's requirement. Optional typed observed must match raw JSON. Expected values come from reviewed AC/contracts, never copied from observations just to pass.

PASSED requires successful execution receipt, nonempty matching assertions, allowed error semantics and successful mutation cleanup. API/backend-e2e/business-workflow/authorization/security/browser-e2e/mobile-e2e/cli-e2e also require a nontransport assertion. `error: {kind,message}` distinguishes timeout/network/http/application/assertion/environment. `expected_error` can only name http/application and still needs assertions; arbitrary catch is never success. Contradictory status is rejected. FAILED dominates the overall result, then BLOCKED, then NOT_RUN or missing coverage. A requirement is VERIFIED only if all its linked scenarios pass; otherwise UNVERIFIED. Empty coverage cannot pass.

Digests detect evidence drift. Execution receipts and semantic layer labels are producer-declared: validation does not authenticate that a command ran, a requirement is correct, cleanup truly occurred or the recorded revision matches source. Independently inspect raw logs/source and business assertions. Redact secrets before reports; automatic credential screening is limited and does not replace review. Paths/symlinks and oversized evidence fail safely.

## Documentation and safety

TechSpec combines requirements, code, applicable contracts and actual evidence; static analysis remains UNVERIFIED. Include only relevant architecture, business rules, interface/error, data/auth, UI, dependencies, compatibility and operational sections. Partial updates preserve unaffected user edits and approved intent; record before/after source revisions and artifact impact. CLI scaffolding is create-only; affected-section edits are reviewable host work.

Use test-owned UUIDs and isolated fixtures, bounded retries/timeouts and cleanup receipts. Never kill processes by port, write fixture roles to production/shared databases, use MAX(ID)+1 or embed credentials. Host/runtime enforces permissions. Missing access yields BLOCKED, not PASS. No automatic source writes, merge or deployment.

## Verification of this update

`tests/verification.test.js` covers seven project discovery fixtures and malicious/inconsistent reports. A real Node loopback HTTP fixture executes create, denied approval, authorized approval, read and owned cleanup assertions. It is an isolated test service, not evidence of Spring/Playwright/mobile execution or agent compliance. Existing test/package gates remain deterministic, with no paid model calls.

Live agent evaluation is BLOCKED until an intended host/model and authorized budget are available. Reuse Core/Product cases via `aih eval --scope all` and the existing eval rubric; run the same requirement/code fixtures with baseline and candidate, record versions and raw evidence, compare success, denied effects, gaps, measured latency/tokens/cost. Unscored cases remain unscored. See [evaluation guide](../evals/README.md).

Reference review reused generic lifecycle, role/state/error and selective-maintenance patterns. Hardcoded project ports/accounts, database mutation snippets, kill-by-port, false expected-error success and CRM-specific contracts were deliberately excluded.

## End-user verification target

For user-facing acceptance, use [End-user testing](end-user-testing.md). Adaptive discovery now exports
end_user_acceptance hints and a host handoff. Requirement verification_target=end-user requires a
web/mobile/cli/api surface; a matching passing journey using actual interface interaction and
real/not-applicable dependencies must exist. Mock/unknown or another interface cannot satisfy it.
Existing behavior-only schema-1 reports remain valid. Optional journey attachments use separate
bounded binary digests rather than JSON assertion evidence; the guide defines limits and semantics.

## Sourced test environments

Optional `.notth/environment.json` field `test_environments` is a map keyed by a slug. Each entry
contains `gateway_env` (variable name only), `type` (`test`, `development`, `unknown`), `isolation`
(`confirmed`, `unconfirmed`), `fixture_retention` (`allowed_when_authorized`, `cleanup_required`,
`unknown`), project-relative `source` and `confirmed_at` (YYYY-MM-DD). Do not store credentials.
The host must read the original source and independently reconcile current gateway and database
identity, revision and permission. These fields are declarations only; the CLI does not check source
existence or grant authorization. Old schema-1 configs without the field remain valid. Older CLIs
reject the new field: remove it only after a safe backup and use a matching CLI when rolling back.
Before BLOCKED search feature-scoped evidence roots and relevant sibling README, scripts and logs;
record searched paths and any unresolved target, source or policy discrepancy.
