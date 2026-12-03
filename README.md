# pr-companion

A read-only Windows taskbar flyout that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The shell adapts [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion).

![PR Companion](docs/screenshot.png)

## Run

Install the .NET 8 SDK, the WebView2 Runtime, GitHub CLI, and Azure CLI. The GitHub CLI must support `gh auth status --json hosts`.

1. Sign in to GitHub with `gh auth login`.
2. Sign in to Azure with `az login --allow-no-subscriptions`.
3. Run `dotnet run --project src\PrCompanion\PrCompanion.csproj`.
4. Open **More** → **Settings** and add each Azure DevOps organization.
5. Right-click the taskbar button and select **Pin to taskbar**.

## Use

The popup opens above the taskbar button and matches the Windows light or dark theme. Press **Ctrl+Alt+P** or select the taskbar or tray icon to toggle it. Select outside the popup to minimize it.

- Select a row to open the PR in your browser.
- Select the row arrow or press **Space** to show checks, policies, reviewers, and branches.
- Hover over or focus a status icon to see blockers.
- Right-click a row or press **Shift+F10** to open links or copy the URL, branch name, or Markdown link.
- Use Search and the repository selector to filter your PRs.
- Use the tray menu to refresh, enable **Start with Windows**, open the log, or exit.

| Key | Action |
|---|---|
| `Ctrl+Alt+P` | Toggle the popup |
| `/` | Focus search |
| `j` / `k` or arrows | Move between PRs |
| `Enter` | Open the PR in your browser |
| `Space` | Expand or collapse details |
| `c` | Copy the PR link |
| `Shift+F10` | Open the row menu |
| `r` | Refresh |
| `Esc` | Close the menu, clear search, leave settings, or hide the popup |

Settings live in `%LOCALAPPDATA%\PrCompanion\settings.json`. Diagnostic logs live in `%LOCALAPPDATA%\PrCompanion\logs\app.log` (one rotated `app.log.1`, 1 MiB max each). Credentials stay in the CLI and native process.

## Browser preview

Open `src/PrCompanion/wwwroot/index.html?demo` in Edge to preview the UI with fictional data. Add `&state=ok`, `&state=adoerror`, `&state=signedout`, or `&state=empty` to switch states.

## Development

```powershell
dotnet test PrCompanion.sln
node --test tests\ui-status.test.cjs
```

## Attribution

The taskbar host, popup lifecycle, and theme tokens adapt [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). See `THIRD-PARTY-NOTICES.txt`. This repository does not have a license yet [TBD].

The GitHub icon comes from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). The Azure DevOps icon comes from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Azure_DevOps_icon.svg).
