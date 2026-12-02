# pr-companion

A small, read-only taskbar companion that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The design follows [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion): a .NET WinForms host with a WebView2 popup that renders plain HTML, CSS, and JavaScript.

The Windows-only popup follows the Windows 11 flyout style and uses the system light or dark theme. It combines pull requests from enabled GitHub accounts. Azure DevOps organizations are selected in Settings.

## Run

Install the .NET 8 SDK, the WebView2 Runtime, GitHub CLI, and Azure CLI. The GitHub CLI must support `gh auth status --json hosts`.

1. Sign in to your GitHub accounts with `gh auth login`.
2. Sign in to Azure with `az login --allow-no-subscriptions`.
3. Run `dotnet run --project src\PrCompanion\PrCompanion.csproj`.
4. Open **More** → **Settings** and add each Azure DevOps organization. Enter a tenant ID or domain if the organization uses a different Azure tenant.
5. Right-click the app button on the taskbar and select **Pin to taskbar**.

Select the taskbar button to open or minimize the popup. Select outside the popup to minimize it without removing its taskbar button. The notification-area icon also opens or minimizes the popup.

Select a repository beside Search to filter the list. Hover over or focus a status icon to see checks and policies.
Details show failed, pending, and unknown checks and policies by name. Successful results appear as a count.

Select a row to open the PR in your browser. Select its arrow to show details.
Right-click a row for checks, builds, repository links, and copy commands. Use **Shift+F10** for the same menu with the keyboard.

The menu also offers **Open in VS Code** and **Open in GitHub Copilot**.
VS Code opens GitHub.com PRs and requires the [GitHub Pull Requests extension](https://marketplace.visualstudio.com/items?itemName=GitHub.vscode-pull-request-github). VS Code has no Azure DevOps PR view.
For GitHub.com PRs, the Copilot app opens its [PR view](https://docs.github.com/en/copilot/how-tos/github-copilot-app/open-with-deep-links). The link does not create a session.
The Copilot app has no deep link for Azure DevOps PRs. PR Companion copies the PR link and opens the app. Press **Ctrl+K** and paste the link. If a session for that PR exists, the app opens it. If not, the app creates one. This requires the Azure DevOps extension in the Copilot app.

To exit, select **Close window** from the taskbar menu or **Exit** from the notification-area menu. To reopen the popup, launch the executable or select its pinned taskbar button. A second launch activates the existing instance.

The app runs from the project folder. Keep that folder in place to preserve the pinned shortcut. To update a development build, exit the app and run the command again. Automatic updates are not available.

The app stores settings in `%LOCALAPPDATA%\PrCompanion\settings.json`. Credentials stay in the CLI and the native process. The WebView does not receive tokens.

The app keeps the latest results in memory. If a provider fails, the popup shows the error and any cached results. The cache does not persist after exit. Azure DevOps rows show the PR creation date because the list API does not provide an update date. The app marks incomplete check and policy data as unknown.

## Interface

![My pull requests, dark](docs/mockup/mine-dark.png) ![Expanded PR, light](docs/mockup/expanded-light.png)

![Sign-in expired, light](docs/mockup/error-light.png) ![More menu, light](docs/mockup/menu-light.png) ![Settings, dark](docs/mockup/settings-dark.png)

## Mockup

The UI in `src/PrCompanion/wwwroot` runs in a browser without the host. It uses fictional demo data.

1. Open `src/PrCompanion/wwwroot/index.html?demo` in Edge.
2. To show a state, add `&state=` with one of these values: `ok`, `adoerror`, `signedout`, or `empty`. You can also use **More** (`...`) → **Preview state**.
3. To show one provider, use **More** → **Show**. To manage GitHub accounts and Azure DevOps organizations, open **More** → **Settings**.
4. To remove the centered popup frame, add `&fill`.

| Key                     | Action                                                              |
| ----------------------- | ------------------------------------------------------------------- |
| `/`                     | Focus search                                                        |
| `j` / `k` or arrow keys | Move between PRs                                                    |
| `Enter`                 | Open the PR                                                         |
| `Space`                 | Expand or collapse the PR details                                   |
| `c`                     | Copy the PR link                                                    |
| `Shift+F10`             | Open the row menu                                                   |
| `r`                     | Refresh                                                             |
| `Esc`                   | Close the menu, clear the search, leave settings, or hide the popup |

## Development

Run the .NET tests:

```powershell
dotnet test tests\PrCompanion.Tests\PrCompanion.Tests.csproj
```

Run the interface tests with Node.js:

```powershell
node --test tests\ui-status.test.cjs
```

## Attribution

The taskbar host, popup lifecycle, UI structure, and theme variables adapt patterns from [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). See `THIRD-PARTY-NOTICES.txt` for its license. This repository does not have a license yet [TBD].

The GitHub icon comes from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0). The Azure DevOps icon comes from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Azure_DevOps_icon.svg).
