using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class PullRequestAppLinksTests
{
    [Theory]
    [InlineData("https://github.com/acme/app/pull/42")]
    [InlineData("https://github.com/acme/app/pull/42/")]
    public void VsCodeOpensTheGitHubPullRequestWithoutCheckout(string value)
    {
        var launch = PullRequestAppLinks.Create("vscode", value);
        Assert.Equal("vscode", launch.Link.Scheme);
        Assert.Equal("github.vscode-pull-request-github", launch.Link.Host);
        Assert.Equal("/open-pull-request-webview", launch.Link.AbsolutePath);
        Assert.Equal("https://github.com/acme/app/pull/42",
            Uri.UnescapeDataString(launch.Link.Query["?uri=".Length..]));
        Assert.Null(launch.CopyText);
    }

    [Fact]
    public void CopilotOpensTheGitHubPullRequestDirectlyWhenTheAppIsInstalled()
    {
        var launch = PullRequestAppLinks.Create("copilot", "https://github.com/acme/app/pull/42/");
        Assert.Equal("ghapp://github.com/acme/app/pull/42", launch.Link.OriginalString);
        Assert.Null(launch.CopyText);
    }

    [Fact]
    public void CopilotFallsBackToTheHostedLauncher()
    {
        var launch = PullRequestAppLinks.Create("copilot", "https://github.com/acme/app/pull/42", copilotHandlerInstalled: false);
        Assert.Equal("https://github.com/copilot/app/launch?open=ghapp%3A%2F%2Fgithub.com%2Facme%2Fapp%2Fpull%2F42",
            launch.Link.OriginalString);
    }

    [Theory]
    [InlineData("https://dev.azure.com/acme/Web/_git/app/pullrequest/42")]
    [InlineData("https://acme.visualstudio.com/Web/_git/app/pullrequest/42/")]
    public void CopilotOpensTheAppAndCopiesAzureDevOpsLinksForQuickOpen(string value)
    {
        var launch = PullRequestAppLinks.Create("copilot", value);
        Assert.Equal("ghapp://", launch.Link.OriginalString);
        Assert.Equal(value.TrimEnd('/'), launch.CopyText);
    }

    [Fact]
    public void VsCodeRejectsAzureDevOpsPullRequests()
    {
        Assert.Throws<InvalidOperationException>(() =>
            PullRequestAppLinks.Create("vscode", "https://dev.azure.com/acme/Web/_git/app/pullrequest/42"));
    }

    [Theory]
    [InlineData("http://github.com/acme/app/pull/42")]
    [InlineData("https://github.com.evil.test/acme/app/pull/42")]
    [InlineData("https://user@github.com/acme/app/pull/42")]
    [InlineData("https://github.com:444/acme/app/pull/42")]
    [InlineData("https://github.com/acme/app/pull/0")]
    [InlineData("https://github.com/acme/app/issues/42")]
    [InlineData("https://github.com/acme/app/pull/42?uri=other")]
    [InlineData("https://github.com/acme/app/pull/42#other")]
    [InlineData("https://dev.azure.com/acme/Web/_git/app/pullrequest/42?x=1")]
    [InlineData("https://dev.azure.com/acme/Web/_git/app")]
    [InlineData("vscode://other.extension/run")]
    public void AppLinksRejectUnexpectedTargets(string value)
    {
        Assert.Throws<InvalidOperationException>(() => PullRequestAppLinks.Create("vscode", value));
        Assert.Throws<InvalidOperationException>(() => PullRequestAppLinks.Create("copilot", value));
    }

    [Fact]
    public void AppLinksRejectUnknownApplications()
    {
        Assert.Throws<InvalidOperationException>(() =>
            PullRequestAppLinks.Create("other", "https://github.com/acme/app/pull/42"));
    }
}
