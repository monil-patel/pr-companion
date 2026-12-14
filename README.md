# pr-companion

A read-only Windows taskbar flyout that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The shell adapts [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion).

<img src="docs/screenshots/mine.png" alt="PR Companion showing your pull requests grouped by status" width="428">

## Install

### Prerequisites

- Windows 10 or Windows 11.
- The [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). Most Windows 11 PCs already have it.
- [GitHub CLI](https://cli.github.com/) to show GitHub pull requests, [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli-windows) to show Azure DevOps pull requests, or both.

PR Companion is self-contained. You do not need to install .NET.

### Steps

1. Download the ZIP from the [latest release](https://github.com/monil-patel/pr-companion/releases/latest):
   - `PrCompanion-<version>-win-x64.zip` for most PCs.
   - `PrCompanion-<version>-win-arm64.zip` for ARM PCs, for example Surface Pro with Snapdragon. To check, open **Settings** → **System** → **About** and read **System type**.
2. Unzip it to a permanent folder, for example `%LOCALAPPDATA%\Programs\PrCompanion`. The app updates itself in this folder.
3. Sign in to the CLIs that you use:

   ```powershell
   gh auth login
   az login --allow-no-subscriptions
   ```

4. Run `PrCompanion.exe`. Releases are not code-signed yet. If Windows SmartScreen blocks the app, select **More info**, then **Run anyway**.
5. Follow the welcome steps. For Azure DevOps, add each organization, for example `contoso` for `dev.azure.com/contoso`.
6. Right-click the taskbar button and select **Pin to taskbar**.
7. Right-click the tray icon and select **Start with Windows**.

Press **Ctrl+Alt+P** or select the taskbar button to open PR Companion.

### Updates

PR Companion checks GitHub Releases for updates when it starts. Available updates appear in a compact banner above the footer without a dialog. Select **Update** to open the confirmation dialog before the app downloads the update and restarts. To check at any time, open **More (...)** → **Settings** → **About and updates** and select **Check for updates**. You can also right-click the tray icon and select **Check for updates...**. Turn on **Get beta updates** to get new versions before they reach everyone.

## Tour

| | |
|---|---|
| <img src="docs/screenshots/welcome.png" alt="Welcome screen" width="320"> | <img src="docs/screenshots/details.png" alt="Expanded pull request with branch, reviewers, and checks" width="320"> |
| **Welcome.** First run walks you through GitHub and Azure DevOps sign-in. | **Details.** Select a row to see the branch, reviewers, and checks. |
| <img src="docs/screenshots/review.png" alt="To review tab with direct requests and separate reviewer group dropdowns" width="320"> | <img src="docs/screenshots/menu.png" alt="Row menu with open, copy, and hide actions" width="320"> |
| **To review.** Direct requests and separate dropdowns for each team or reviewer group. | **Row menu.** Right-click a row to open checks or the repository, copy links, or hide an author or repository. |
| <img src="docs/screenshots/settings.png" alt="Settings index with Accounts, Review groups, Hidden pull requests, and About and updates" width="320"> | <img src="docs/screenshots/about.png" alt="About and updates page with version, Check for updates, and beta toggle" width="320"> |
| **Settings.** Manage accounts, watched review groups, hidden pull requests, and updates. | **About.** See the installed version, check for updates, and opt in to beta builds. |

## Release rings

The **Build Release** workflow tests and packages `main` automatically after each push. Successful builds publish a GitHub prerelease for users with **Get beta updates** turned on. Each release increments the patch number above the highest existing version tag. Beta builds run serially. GitHub keeps only one pending release run, so rapid pushes can skip intermediate revisions. A manual run on `main` also publishes a beta release.

To ship a tested beta release to all users:

1. Open **Actions** → **Promote Release**.
2. Select **Run workflow** on `main`.
3. Enter the beta tag, for example `v0.1.3`.
4. Run the workflow.

Promotion requires complete x64 and ARM64 packages. It marks the selected release as stable and latest without a rebuild. Stable users only receive the GitHub "latest" release. Automatic beta releases do not change that selection.

## Build from source

Install the .NET 8 SDK, the WebView2 Runtime, GitHub CLI, and Azure CLI. The GitHub CLI must support `gh auth status --json hosts`.

1. Sign in to GitHub with `gh auth login`.
2. Sign in to Azure with `az login --allow-no-subscriptions`.
3. Run `dotnet run --project src\PrCompanion\PrCompanion.csproj`.
4. Open **More** → **Settings** → **Accounts** and add each Azure DevOps organization.
5. Right-click the taskbar button and select **Pin to taskbar**.

## Use

The popup opens above the taskbar button and matches the Windows light or dark theme. Its default size is 448 × 728 logical pixels. It scales with display DPI and fits within smaller screens. Press **Ctrl+Alt+P** or select the taskbar or tray icon to toggle it. Select outside the popup to minimize it.

PR titles lead each row. Repository names and aligned PR IDs provide secondary context. Review requests include author avatars, with initials if unavailable. Hover over a row or expand it to see the author, full repository name, and update time.

The native app fetches avatars with CLI credentials and caches the images in memory. Credentials never reach the web view.

Settings has separate pages for Accounts, Review groups, Hidden pull requests, and About and updates. Select Back or press Escape to return to the Settings index.

- Select a row or press **Space** to show checks, policies, reviewers, and branches.
- Hover over a row and select the open button, press **Enter**, or right-click to open the PR in your browser.
- Hover over or focus a status icon to see blockers, review groups, and teammate approval.
- Right-click a row or press **Shift+F10** to open links or copy the URL, branch name, or Markdown link.
- Use Search and the repository selector to filter your PRs.
- In the **More (...)** menu, select **Status** or **Repository** under **Group by**. The saved choice applies to both tabs.
- In **Status** mode, each team or group has a separate dropdown under **To review**. Select its header to show requests. Long names use an ellipsis. Hover over the header for the full name. A request appears under each group that requested it.
- In **Settings** → **Hidden pull requests**, select an author or repository from the fetched PRs, then select **Hide**. You can also right-click a PR and select **Hide this author** or **Hide this repository**.
- Hidden rules apply to both tabs and badge counts. Author rules match the displayed name within an account. Repository rules match the exact URL across accounts. Rules stay on this device. Select **Show** beside a rule to remove it.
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
node --test tests
```

## Attribution

PR Companion is licensed under the [MIT License](LICENSE).

The taskbar host, popup lifecycle, and theme tokens adapt [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). See `THIRD-PARTY-NOTICES.txt`.

The GitHub icon comes from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). The Azure DevOps icon comes from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Azure_DevOps_icon.svg).
