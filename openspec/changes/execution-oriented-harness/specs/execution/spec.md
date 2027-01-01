# Execution boundary

## ADDED Requirements

### Requirement: Source-bound completion
Strict completion SHALL require current results of required approved checks and sufficient acceptance coverage.

#### Scenario: Stale or failed verification
- WHEN source, check selection, or acceptance criteria change or a required check fails
- THEN a historical successful report SHALL NOT allow current completion.

#### Scenario: Workflow entry and completion
- WHEN a caller requests delivery for a change that has not completed prerequisites
- THEN the strict workflow SHALL report the missing conditions rather than declaring delivery ready.

### Requirement: Authorized feedback loop
The opt-in runner SHALL execute only expressly approved commands, return bounded structured results and leave code repair to the host.

#### Scenario: Environment unavailable
- WHEN an approved executable or dependency is missing
- THEN the runner SHALL report a blocker and SHALL NOT install it or blindly retry.

#### Scenario: Recovery
- WHEN a task is resumed after source or acceptance changes
- THEN the recovery summary SHALL distinguish prior reports from current eligible results.
