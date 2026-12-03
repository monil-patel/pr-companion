using System.Drawing;
using System.Text.Json;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class ProviderTests
{
    [Fact]
    public void ActiveAccountWinsWhenTheCliListsDuplicateLogins()
    {
        using var document = JsonDocument.Parse("""
        [{"login":"alex","active":false},{"login":"alex","active":true},{"login":"sam","active":false}]
        """);
        var accounts = GitHubProvider.SelectAccounts(document.RootElement).ToArray();
        Assert.Equal(2, accounts.Length);
        Assert.True(accounts[0].Flag("active"));
        Assert.Equal(new[] { "auth", "token", "--hostname", "github.com" },
            GitHubProvider.TokenArguments("github.com", "alex", true));
        Assert.Equal(new[] { "auth", "token", "--hostname", "github.com", "--user", "sam" },
            GitHubProvider.TokenArguments("github.com", "sam", false));
    }

    [Fact]
    public void GraphQlPartialErrorsPreserveAvailableData()
    {
        using var partial = JsonDocument.Parse("""{"data":{"search":{}},"errors":[{"message":"Access denied."}]}""");
        Assert.Equal("Access denied.", Assert.Single(Api.GraphQlWarnings(partial.RootElement)));
        using var fatal = JsonDocument.Parse("""{"data":null,"errors":[{"message":"Access denied."}]}""");
        Assert.Throws<InvalidOperationException>(() => Api.GraphQlWarnings(fatal.RootElement));
    }

    [Fact]
    public void FailedChecksAreNotMaskedByUnknownChecks()
    {
        var result = GitHubProvider.Summarize([new("build", "failure"), new("other", "unknown")]);
        Assert.Equal("failure", result.State);
        Assert.Equal(1, result.Failed);
        Assert.Equal("unknown", GitHubProvider.Summarize([]).State);
        Assert.Equal("unknown", GitHubProvider.Summarize([new("other", "unknown")]).State);
    }

    [Fact]
    public void GitHubMergeReadinessUsesGitHubMergeState()
    {
        using var document = JsonDocument.Parse("""
        {
          "number": 12, "title": "Title", "url": "https://github.com/acme/repo/pull/12",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "MERGEABLE", "mergeStateStatus": "BLOCKED", "reviewDecision": "APPROVED",
          "headRefName": "branch", "baseRefName": "main", "author": {"login":"alex"},
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[]}, "latestReviews": {"nodes":[{"author":{"login":"pat"}, "state":"APPROVED"}]},
          "commits": {"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":false},"nodes":[
            {"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"}
          ]}}}}]}
        }
        """);
        var pr = GitHubProvider.ParsePullRequest(document.RootElement, "github.com", "alex");
        Assert.False(pr.MergeReady);
        Assert.Equal("success", pr.Checks.State);
        Assert.Equal("approved", Assert.Single(pr.Reviewers).Vote);
    }

    [Fact]
    public void TruncatedGitHubChecksAreUnknown()
    {
        using var document = JsonDocument.Parse("""
        {
          "number": 12, "title": "Title", "url": "https://github.com/acme/repo/pull/12",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": "APPROVED",
          "headRefName": "branch", "baseRefName": "main", "author": {"login":"alex"},
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[]}, "latestReviews": {"nodes":[]},
          "commits": {"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"pageInfo":{"hasNextPage":true},"nodes":[]}}}}]}
        }
        """);
        var pr = GitHubProvider.ParsePullRequest(document.RootElement, "github.com", "alex");
        Assert.Equal("unknown", pr.Checks.State);
    }

    [Fact]
    public void PartialGitHubFieldsRemainUnknown()
    {
        using var document = JsonDocument.Parse("""
        {
          "number": 12, "title": "Title", "url": "https://github.com/acme/repo/pull/12",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "UNKNOWN", "mergeStateStatus": "UNKNOWN", "reviewDecision": null,
          "headRefName": "branch", "baseRefName": "main", "author": null,
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[null]}, "latestReviews": {"nodes":[null]},
          "commits": {"nodes":[{"commit":{"statusCheckRollup":{"contexts":null}}}]}
        }
        """);
        var pr = GitHubProvider.ParsePullRequest(document.RootElement, "github.com", "alex");
        Assert.Equal("unknown", pr.Review);
        Assert.Equal("unknown", pr.Checks.State);
        Assert.False(pr.MergeReady);
        Assert.Empty(pr.Reviewers);
    }

    [Fact]
    public void AzureDevOpsUsesCreatedDateAndFailedPolicies()
    {
        using var pr = JsonDocument.Parse("""
        {
          "pullRequestId": 15, "title": "Title", "sourceRefName": "refs/heads/feature",
          "targetRefName": "refs/heads/main", "creationDate": "2026-01-02T00:00:00Z",
          "mergeStatus": "succeeded", "createdBy": {"displayName":"Alex"},
          "repository": {"name":"service"}, "reviewers": [{"displayName":"Pat","vote":10,"isRequired":true}]
        }
        """);
        using var policies = JsonDocument.Parse("""
        {"value":[{"status":"rejected","configuration":{"type":{"displayName":"Build"}}}]}
        """);
        var result = AzureDevOpsProvider.ParsePullRequest(pr.RootElement, policies.RootElement,
            new AdoOrganization { Name = "contoso" }, "Platform");
        Assert.Equal("Created", result.DateLabel);
        Assert.Equal("feature", result.Head);
        Assert.False(result.MergeReady);
        Assert.Equal("failure", result.Checks.State);
        Assert.Equal("approved", Assert.Single(result.Reviewers).Vote);
    }

    [Fact]
    public void CliAvailabilityDetectsSystemAndMissingExecutables()
    {
        Assert.True(Cli.IsAvailable("cmd"));
        Assert.False(Cli.IsAvailable("pr-companion-nonexistent-cli-xyz"));
    }

    [Fact]
    public void PopupBoundsScaleToTargetMonitorDpiAndClampToWorkArea()
    {
        var hiDpiBounds = new Rectangle(-2496, 0, 2496, 1664);
        var hiDpiWork = new Rectangle(-2496, 0, 2496, 1592);
        var onHiDpi = PopupForm.CalculatePopupBounds(hiDpiBounds, hiDpiWork, 144, new Point(-1200, 1620));
        Assert.Equal(570, onHiDpi.Width);
        Assert.Equal(960, onHiDpi.Height);
        Assert.Equal(-1200 - 285, onHiDpi.X);
        Assert.Equal(1592 - 960 - 12, onHiDpi.Y);

        var stdBounds = new Rectangle(0, 0, 3440, 1440);
        var stdWork = new Rectangle(0, 0, 3440, 1392);
        var onStd = PopupForm.CalculatePopupBounds(stdBounds, stdWork, 96, new Point(3420, 1410));
        Assert.Equal(380, onStd.Width);
        Assert.Equal(640, onStd.Height);
        Assert.Equal(3440 - 380 - 8, onStd.X);
        Assert.Equal(1392 - 640 - 8, onStd.Y);
    }

    [Fact]
    public void PopupBoundsIgnoreStaleAnchorFromAnotherMonitor()
    {
        var stdBounds = new Rectangle(0, 0, 3440, 1440);
        var stdWork = new Rectangle(0, 0, 3440, 1392);
        var otherMonitorTaskbarPoint = new Point(-1200, 1620);

        Assert.False(PopupForm.IsTaskbarPoint(stdBounds, stdWork, otherMonitorTaskbarPoint));
        var bounds = PopupForm.CalculatePopupBounds(stdBounds, stdWork, 96, otherMonitorTaskbarPoint);
        Assert.Equal(new Rectangle(3440 - 380 - 8, 1392 - 640 - 8, 380, 640), bounds);
    }

    [Fact]
    public async Task GitHubLiveSmokeTestWhenRequested()
    {
        if (Environment.GetEnvironmentVariable("PR_COMPANION_TEST_GITHUB_LIVE") != "1") return;
        var result = await new GitHubProvider().LoadAsync(new AppSettings());
        Assert.Contains(result.Accounts, a => a.Ok && a.Enabled);
        var failures = result.Accounts.Where(a => a.Enabled && !a.Ok).Select(a => $"{a.Label}: {a.Scope}").ToList();
        Assert.True(failures.Count == 0, string.Join(" | ", failures));
    }

    [Fact]
    public async Task AzureDevOpsLiveSmokeTestWhenRequested()
    {
        var org = Environment.GetEnvironmentVariable("PR_COMPANION_TEST_ADO_ORG");
        if (string.IsNullOrWhiteSpace(org)) return;
        var result = await new AzureDevOpsProvider().LoadAsync(new AppSettings
        {
            Organizations = [new AdoOrganization { Name = org, Tenant = Environment.GetEnvironmentVariable("PR_COMPANION_TEST_ADO_TENANT") }]
        });
        Assert.True(result.State.Ok, result.State.Message);
        Assert.All(result.PullRequests, pr => Assert.Equal("author", pr.Role));
        if (Environment.GetEnvironmentVariable("PR_COMPANION_TEST_ADO_EXPECT_PRS") == "1")
            Assert.NotEmpty(result.PullRequests);
    }
}
