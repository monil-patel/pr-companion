using System.Text.RegularExpressions;

namespace PrCompanion;

internal sealed record PullRequestAppLaunch(Uri Link, string? CopyText = null);

internal static class PullRequestAppLinks
{
    private const string CopilotLauncher = "https://github.com/copilot/app/launch?open=";

    public static PullRequestAppLaunch Create(string app, string value, bool copilotHandlerInstalled = true)
    {
        var (url, isAzureDevOps) = Parse(value);
        var path = url.AbsolutePath.TrimEnd('/');
        return app switch
        {
            "vscode" when isAzureDevOps => throw new InvalidOperationException(
                "VS Code has no pull request view for Azure DevOps."),
            "vscode" => new(new Uri("vscode://github.vscode-pull-request-github/open-pull-request-webview?uri="
                + Uri.EscapeDataString("https://github.com" + path))),
            // The Copilot app has no deep link for Azure DevOps PRs. Its Quick Open accepts the PR URL
            // and reuses the existing session for that PR, so the host copies the URL for pasting.
            "copilot" when isAzureDevOps => new(CopilotLink("ghapp://", copilotHandlerInstalled), url.AbsoluteUri.TrimEnd('/')),
            "copilot" => new(CopilotLink("ghapp://github.com" + path, copilotHandlerInstalled)),
            _ => throw new InvalidOperationException("Choose VS Code or GitHub Copilot.")
        };
    }

    private static Uri CopilotLink(string appLink, bool handlerInstalled) =>
        new(handlerInstalled ? appLink : CopilotLauncher + Uri.EscapeDataString(appLink));

    private static (Uri Url, bool IsAzureDevOps) Parse(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var url)
            || url.Scheme != Uri.UriSchemeHttps
            || !url.IsDefaultPort || url.UserInfo.Length != 0
            || url.Query.Length != 0 || url.Fragment.Length != 0)
            throw new InvalidOperationException("Enter a valid HTTPS pull request link.");

        var host = url.Host;
        var isAzureDevOps = host.Equals("dev.azure.com", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".visualstudio.com", StringComparison.OrdinalIgnoreCase);
        var validPath = host.Equals("dev.azure.com", StringComparison.OrdinalIgnoreCase)
            ? Regex.IsMatch(url.AbsolutePath, @"^/[^/]+/[^/]+/_git/[^/]+/pullrequest/[1-9][0-9]*/?$")
            : isAzureDevOps
                ? Regex.IsMatch(url.AbsolutePath, @"^/(?:DefaultCollection/)?[^/]+/_git/[^/]+/pullrequest/[1-9][0-9]*/?$")
                : host.Equals("github.com", StringComparison.OrdinalIgnoreCase)
                    && Regex.IsMatch(url.AbsolutePath, @"^/[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*/?$");
        if (!validPath) throw new InvalidOperationException("Enter a valid pull request link.");
        return (url, isAzureDevOps);
    }
}
