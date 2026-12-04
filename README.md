# pr-companion

A read-only Windows taskbar flyout that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The shell adapts [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion).

![PR Companion](docs/screenshot.png)

## Install

Download the ZIP for your Windows architecture (`win-x64` or `win-arm64`) from [Releases](https://github.com/monil-patel/pr-companion/releases/latest).

1. Unzip to a permanent folder (for example `%LOCALAPPDATA%\Programs\PrCompanion`).
2. Run `PrCompanion.exe`.
3. Right-click the taskbar button and select **Pin to taskbar**.
4. Right-click the tray icon to enable **Start with Windows** or **Check for updates...**.

PR Companion is self-contained and checks GitHub Releases for updates automatically after startup. No .NET install is required. Install the WebView2 Runtime if it is not already on your PC, plus `gh` and/or `az` CLI.

Open **More** → **Settings** → **About** to see the installed version, check for updates, or turn on **Get beta updates**.

## Release rings

Every `v*` tag publishes a GitHub prerelease. Only users with **Get beta updates** turned on receive it. To ship a release to all users, run the **Promote Release** workflow with the tag. The workflow marks the release as stable and latest. Stable users only receive the GitHub "latest" release.

## Build from source

Install the .NET 8 SDK, the WebView2 Runtime, GitHub CLI, and Azure CLI. The GitHub CLI must support `gh auth status --json hosts`.

1. Sign in to GitHub with `gh auth login`.
2. Sign in to Azure with `az login --allow-no-subscriptions`.
3. Run `dotnet run --project src\PrCompanion\PrCompanion.csproj`.
4. Open **More** → **Settings** and add each Azure DevOps organization.
5. Right-click the taskbar button and select **Pin to taskbar**.

## Use

The popup opens above the taskbar button and matches the Windows light or dark theme. Press **Ctrl+Alt+P** or select the taskbar or tray icon to toggle it. Select outside the popup to minimize it.

- Select a row or press **Space** to show checks, policies, reviewers, and branches.
- Hover over a row and select the open button, press **Enter**, or right-click to open the PR in your browser.
- Hover over or focus a status icon to see blockers.
- Right-click a row or press **Shift+F10** to open links or copy the URL, branch name, or Markdown link.
- Use Search and the repository selector to filter your PRs.
- In the **More (...)** menu, select **Status** or **Repository** under **Group by**. The saved choice applies to both tabs.
- Select **?** in the header or press **?** to open the User guide.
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
| `?` | Open or close the User guide |
| `Esc` | Close the menu, clear search, go back, or hide the popup |

Settings live in `%LOCALAPPDATA%\PrCompanion\settings.json`. Diagnostic logs live in `%LOCALAPPDATA%\PrCompanion\logs\app.log` (one rotated `app.log.1`, 1 MiB max each). Credentials stay in the CLI and native process.

Azure DevOps and GitHub failures appear in the log as `ado.load.error`, `ado.policy.error`, or `github.load.error`. PR Companion caches the Azure CLI access token in memory until five minutes before expiry and clears it on manual refresh or HTTP 401. Transient timeouts or network errors keep cached results and show a subtle retry notice in the footer until three consecutive failures occur. The banner suggests `az login` or `gh auth login` only for authentication failures.

## Browser preview

Open `src/PrCompanion/wwwroot/index.html?demo` in Edge to preview the UI with sample data. Add `&state=welcome`, `&state=ok`, `&state=signedout`, `&state=nocli`, `&state=noorg`, `&state=adoerror`, or `&state=empty` to switch states. Add `&view=help` to open the User guide directly.

## Development

```powershell
dotnet test PrCompanion.sln
node --test tests\ui-status.test.cjs
```

## Attribution

The taskbar host, popup lifecycle, and theme tokens adapt [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). See `THIRD-PARTY-NOTICES.txt`. This repository does not have a license yet [TBD].

The GitHub icon comes from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). The Azure DevOps icon comes from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Azure_DevOps_icon.svg).
