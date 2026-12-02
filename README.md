# pr-companion

A small, read-only taskbar companion that shows your GitHub and Azure DevOps pull requests. It uses your existing `gh` and `az` CLI sign-ins. The design follows [shanselman/opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion): a .NET WinForms host with a WebView2 popup that renders plain HTML, CSS, and JavaScript.

![Mine tab](docs/mockup/mine-dark.png) ![Reviews tab](docs/mockup/reviews.png) ![Expanded PR](docs/mockup/expanded.png)

## Mockup

The UI in `src/PrCompanion/wwwroot` runs in a browser without the host. It uses fictional demo data.

1. Open `src/PrCompanion/wwwroot/index.html?demo` in Edge.
2. To show a state, add `&state=` with one of these values: `ok`, `adoerror`, `signedout`, or `empty`. You can also use the `...` menu.
3. To remove the centered popup frame, add `&fill`.

| Key | Action |
|---|---|
| `/` | Focus search |
| `j` / `k` or arrow keys | Move between PRs |
| `Enter` | Expand or collapse a PR |
| `o` | Open the PR |
| `c` | Copy the PR link |
| `1` / `2` | Switch tabs |
| `r` | Refresh |
| `Esc` | Close the menu, clear the search, or hide the popup |

## Attribution

The UI structure and theme variables adapt patterns from [opencalendarcompanion](https://github.com/shanselman/opencalendarcompanion) (MIT). This repository does not have a license yet [TBD].