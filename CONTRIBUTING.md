# Contributing to PR Companion

Thank you for your interest in PR Companion. Contributions are welcome for bug fixes, accessibility improvements, tests, and documentation.

## Prerequisites

- Windows 10 or Windows 11.
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0).
- [Node.js 20+](https://nodejs.org/) to run the UI and release workflow tests.
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
- [GitHub CLI (`gh`)](https://cli.github.com/) or [Azure CLI (`az`)](https://learn.microsoft.com/cli/azure/install-azure-cli-windows) for live testing.

## Local Development

Run all automated tests:

```powershell
dotnet test PrCompanion.sln -c Release --nologo
node --test tests
```

Or run the helper script:

```powershell
.\scripts\dev.ps1 -Test
```

Run a Debug instance alongside an installed Release copy:

```powershell
.\scripts\dev.ps1 -Run
```

Debug builds use `PrCompanion.Dev`, a separate tray icon, and the **Ctrl+Alt+D** hotkey.

Preview UI changes in Microsoft Edge without a rebuild by opening `src\PrCompanion\wwwroot\index.html?demo`. Append `&state=welcome|ok|signedout|nocli|noorg|adoerror|empty` or `&view=help` to test specific states. Web assets under `src\PrCompanion\wwwroot\` are embedded resources, so rebuild the project before you test changes in the native executable.

## Pull Request Guidelines

- Open an issue first for large features or behavior changes.
- Keep pull requests focused on one change.
- Add or update tests in `tests\PrCompanion.Tests\` or `tests\ui-status.test.cjs` for behavior changes.
- Verify that `dotnet test PrCompanion.sln -c Release --nologo` and `node --test tests` pass with zero warnings.
- Follow the project invariants:
  - Keep PR Companion read-only.
  - Keep credentials in `gh`, `az`, and native process memory. Never persist, log, or send tokens to WebView2.
  - Treat PR titles, branch names, and reviewer names as untrusted. Build DOM nodes with `h()` (`textContent`), never `innerHTML`.

## Security Issues

Do not report security vulnerabilities in public issues or pull requests. Follow the instructions in [SECURITY.md](SECURITY.md).
