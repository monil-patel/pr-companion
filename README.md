# pr-companion

A small, read-only taskbar companion that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The design follows [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion): a .NET WinForms host with a WebView2 popup that renders plain HTML, CSS, and JavaScript.

The popup follows the Windows 11 flyout style. It uses the system light or dark theme.

![Mine tab, dark](docs/mockup/mine-dark.png) ![Review tab, dark](docs/mockup/reviews-dark.png) ![Expanded PR, light](docs/mockup/expanded-light.png)

![Sign-in expired, light](docs/mockup/error-light.png) ![More menu, light](docs/mockup/menu-light.png) ![Settings, dark](docs/mockup/settings-dark.png)

## Mockup

The UI in `src/PrCompanion/wwwroot` runs in a browser without the host. It uses fictional demo data.

1. Open `src/PrCompanion/wwwroot/index.html?demo` in Edge.
2. To show a state, add `&state=` with one of these values: `ok`, `adoerror`, `signedout`, or `empty`. You can also use **More** (`...`) → **Preview state**.
3. To show one provider, use **More** → **Show**.
4. To remove the centered popup frame, add `&fill`.

| Key | Action |
|---|---|
| `/` | Focus search |
| `j` / `k` or arrow keys | Move between PRs |
| `Enter` | Open the PR |
| `Space` | Expand or collapse the PR details |
| `c` | Copy the PR link |
| `1` / `2` | Switch tabs |
| `r` | Refresh |
| `Esc` | Close the menu, clear the search, leave settings, or hide the popup |

## Attribution

The UI structure and theme variables adapt patterns from [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). This repository does not have a license yet [TBD].