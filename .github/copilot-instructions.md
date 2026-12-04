# PR Companion Development Guide

PR Companion is a read-only Windows taskbar flyout (.NET 8 WinForms + WebView2 + vanilla JS/CSS) that lists authored GitHub and Azure DevOps pull requests using local `gh` and `az` CLI sessions.

## Architecture

- `src/PrCompanion/Program.cs` — Entry point, Debug vs Release `AppInfo`, settings mutations, and WebView2 request routing.
- `src/PrCompanion/CompanionApp.cs` — Single-instance mutex, tray icon/menu, and startup updater hook.
- `src/PrCompanion/PopupForm.cs` — Borderless taskbar flyout, DPI-aware positioning, global hotkey, and WebView2 host bridge (`wwwroot/*` served as embedded resources).
- `src/PrCompanion/GitHubProvider.cs` & `src/PrCompanion/AzureDevOpsProvider.cs` — PR fetchers, in-memory PR/token caches, transient failure suppression, and sign-in error classification.
- `src/PrCompanion/Cli.cs` & `src/PrCompanion/Api.cs` — Process runner (`gh`, `az` via `cmd.exe`) and `HttpClient` wrapper with one-shot retry for fast transient HTTP errors.
- `src/PrCompanion/Models.cs`, `SettingsStore.cs`, `Updater.cs`, `AppLog.cs` — Records, `%LOCALAPPDATA%\PrCompanion\settings.json`, GitHub Releases updater, and JSONL diagnostics.
- `src/PrCompanion/wwwroot/` — Static `index.html`, `app.js`, and `app.css` embedded into the assembly at build time.
- `tests/PrCompanion.Tests/` — xUnit tests (`InternalsVisibleTo` enabled on `PrCompanion`).
- `tests/ui-status.test.cjs` — Node built-in test runner (`node:test`) exercising `wwwroot/app.js` in a `vm` sandbox.

## Build, Test, and Validate

Run the same checks as `.github/workflows/ci.yml`:

```powershell
dotnet test PrCompanion.sln -c Release --nologo
node --test tests\ui-status.test.cjs
```

Or use the helper script:

```powershell
.\scripts\dev.ps1 -Test
```

### Optional Live Smoke Tests

Skipped by default unless environment variables are set:

```powershell
$env:PR_COMPANION_TEST_GITHUB_LIVE = "1"
$env:PR_COMPANION_TEST_ADO_ORG = "microsoft" # optional: $env:PR_COMPANION_TEST_ADO_TENANT
dotnet test tests\PrCompanion.Tests\PrCompanion.Tests.csproj --filter FullyQualifiedName~LiveSmokeTest --nologo
```

### Side-by-Side Dev Instance

Debug builds use `AppInfo.Id = "PrCompanion.Dev"`, `app-dev.ico`, and hotkey `Ctrl+Alt+D`, so they run alongside an installed Release `PrCompanion` (`Ctrl+Alt+P`).

```powershell
.\scripts\dev.ps1 -Run
```

### UI Browser Preview (No Build Needed)

Open `src\PrCompanion\wwwroot\index.html?demo` in Edge. Append `&state=welcome|ok|signedout|nocli|noorg|adoerror|empty` or `&view=help`.

### Diagnostic Logs

Both Debug and Release instances write structured JSON lines to `%LOCALAPPDATA%\PrCompanion\logs\app.log` (rotated to `app.log.1` at 1 MiB).

## Invariants

- **Never persist, log, or send tokens to WebView2.** Credentials stay in `gh`/`az` CLI sessions and native process memory only. `AppLog` records metadata and error messages only.
- **Treat PR titles, branch names, and reviewer names as untrusted.** In `wwwroot/app.js`, build DOM nodes with `h()` (`textContent`), never `innerHTML`.
- **Keep `wwwroot/app.js` section markers intact.** `tests/ui-status.test.cjs` slices `app.js` using markers such as `const MINE_BUCKETS`, `// ---------- state ----------`, and `// ---------- rendering ----------`.
- **Rebuild after editing `wwwroot/*`.** Web assets are embedded resources in `PrCompanion.csproj`, so the running `.exe` does not pick up edits until rebuilt.
- **Avoid showing banners for single transient blips.** Transient timeouts or network errors with cached PRs use `ProviderState.Status = "stale"` (`Ok = true`) and surface in the footer until three consecutive failures occur.
