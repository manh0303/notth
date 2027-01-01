# Security reports

Contact the repository owner privately through an agreed channel. Do not put live credentials,
production personal data or exploitable private infrastructure details in issues or PRs.
For a report, provide affected version, minimal synthetic reproduction, impact and suggested containment.

The installer trusts the source checkout and a non-hostile local filesystem. It protects against ordinary
path traversal, symlinks, accidental overwrite and configuration drift. It does not authenticate source
releases, sandbox agents, enforce access controls or guarantee recovery from process/power loss.
Review source provenance and use Git history for recovery. Run in an isolated working copy.

The opt-in verification runner is not a sandbox. An approved executable, build plugin, test,
script, dependency or project configuration can run arbitrary code with the caller's permissions.
Only approve checks in a trusted isolated working copy, with appropriate host permission and no
production access or credentials. Dry-run and content fingerprints bind a reviewed plan but do not
authenticate who approved it. The runner's output redaction is best-effort, not a secrets scanner;
review local evidence before sharing it. Do not treat local receipts or a gate verdict as
cryptographic attestation, business approval, or permission to deploy.
