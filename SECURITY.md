# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in PR Companion, please report it privately using GitHub's **Report a vulnerability** button under the **Security** tab of this repository rather than opening a public issue.

## Security Model

- PR Companion runs locally on Windows and does not operate a backend service or send telemetry.
- Authentication uses your existing local `gh` and `az` CLI sessions. PR Companion does not store passwords or access tokens on disk.
- Diagnostic logs in `%LOCALAPPDATA%\PrCompanion\logs\app.log` record metadata and error messages only, never tokens or PR contents.
- Automatic updates download release archives only from `monil-patel/pr-companion` GitHub Releases and verify the archive contains `PrCompanion.exe` before installing.
