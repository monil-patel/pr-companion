using System.Drawing;
using System.Text.Json;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class ProviderTests
{
    [Fact]
    public void AzureDevOpsTokenResponseParsesEpochAndFallbackExpiry()
    {
        var now = new DateTimeOffset(2026, 12, 3, 21, 0, 0, TimeSpan.Zero);
        var (token, expiresAt) = AzureDevOpsProvider.ParseTokenResponse(
            """{"accessToken":"tok-1","expires_on":1796366710,"expiresOn":"2026-12-03 22:45:10.000000"}""", now);
        Assert.Equal("tok-1", token);
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(1796366710), expiresAt);

        var (fallbackToken, fallbackExpires) = AzureDevOpsProvider.ParseTokenResponse(
            """{"accessToken":"tok-2","expiresOn":"2026-12-03T23:00:00Z"}""", now);
        Assert.Equal("tok-2", fallbackToken);
        Assert.Equal(new DateTimeOffset(2026, 12, 3, 23, 0, 0, TimeSpan.Zero), fallbackExpires);

        Assert.Throws<InvalidOperationException>(() =>
            AzureDevOpsProvider.ParseTokenResponse("""{"accessToken":""}""", now));
    }

    [Fact]
    public async Task TransientHttpErrorsRetryOnceAndNonTransientDoNot()
    {
        Assert.True(Api.IsTransient(new TimeoutException("timed out")));
        Assert.False(Api.IsFastRetryable(new TimeoutException("timed out")));
        Assert.True(Api.IsFastRetryable(new HttpRequestException("offline")));
        Assert.True(Api.IsFastRetryable(new HttpRequestException("unavailable", null, System.Net.HttpStatusCode.ServiceUnavailable)));
        Assert.False(Api.IsTransient(new HttpRequestException("unauthorized", null, System.Net.HttpStatusCode.Unauthorized)));
        Assert.False(Api.IsTransient(new HttpRequestException("forbidden", null, System.Net.HttpStatusCode.Forbidden)));

        var attempts = 0;
        var result = await Api.RetryTransientAsync(() =>
        {
            attempts++;
            if (attempts == 1)
                throw new HttpRequestException("gateway", null, System.Net.HttpStatusCode.BadGateway);
            return Task.FromResult("ok");
        }, delayMs: 0);
        Assert.Equal("ok", result);
        Assert.Equal(2, attempts);

        var authAttempts = 0;
        await Assert.ThrowsAsync<HttpRequestException>(() => Api.RetryTransientAsync<string>(() =>
        {
            authAttempts++;
            throw new HttpRequestException("unauthorized", null, System.Net.HttpStatusCode.Unauthorized);
        }, delayMs: 0));
        Assert.Equal(1, authAttempts);
    }

    [Fact]
    public void TransientFailuresWithCacheSuppressBannerUntilThreshold()
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        Assert.True(AzureDevOpsProvider.ShouldSuppressBanner(true, hasCache: true, AzureDevOpsProvider.RecordFailure(counts, "ado:contoso", true)));
        Assert.True(AzureDevOpsProvider.ShouldSuppressBanner(true, hasCache: true, AzureDevOpsProvider.RecordFailure(counts, "ado:contoso", true)));
        Assert.False(AzureDevOpsProvider.ShouldSuppressBanner(true, hasCache: true, AzureDevOpsProvider.RecordFailure(counts, "ado:contoso", true)));
        Assert.False(AzureDevOpsProvider.ShouldSuppressBanner(true, hasCache: false, 1));
        Assert.False(AzureDevOpsProvider.ShouldSuppressBanner(false, hasCache: true, 1));
    }

    [Fact]
    public void GitHubRecommendsSignInOnlyForAuthenticationFailures()
    {
        Assert.Equal("gh auth login", GitHubProvider.SignInFix(new HttpRequestException("Unauthorized.", null, System.Net.HttpStatusCode.Unauthorized)));
        Assert.Equal("gh auth login", GitHubProvider.SignInFix(new InvalidOperationException("gh failed: You are not logged into any GitHub hosts.")));
        Assert.Null(GitHubProvider.SignInFix(new TimeoutException("gh did not respond within 60 seconds.")));
        Assert.Null(GitHubProvider.SignInFix(new HttpRequestException("Service unavailable.", null, System.Net.HttpStatusCode.ServiceUnavailable)));
    }

    [Fact]
    public void AzureDevOpsDoesNotRecommendSignInForUnrelatedFailures()
    {
        var org = new AdoOrganization { Name = "contoso" };
        Assert.Null(AzureDevOpsProvider.SignInFix(new TimeoutException("az did not respond within 60 seconds."), org));
        Assert.Null(AzureDevOpsProvider.SignInFix(new HttpRequestException("Network unavailable."), org));
        Assert.Null(AzureDevOpsProvider.SignInFix(
            new HttpRequestException("Forbidden.", null, System.Net.HttpStatusCode.Forbidden), org));
        Assert.Null(AzureDevOpsProvider.SignInFix(
            new HttpRequestException("Service unavailable.", null, System.Net.HttpStatusCode.ServiceUnavailable), org));
        Assert.Null(AzureDevOpsProvider.SignInFix(new JsonException("Invalid response."), org));
        Assert.Null(AzureDevOpsProvider.SignInFix(new InvalidOperationException("Azure CLI returned an empty access token."), org));
    }

    [Theory]
    [InlineData(null, "az login --allow-no-subscriptions")]
    [InlineData("contoso.onmicrosoft.com", "az login --allow-no-subscriptions --tenant contoso.onmicrosoft.com")]
    public void AzureDevOpsRecommendsSignInForAuthenticationFailures(string? tenant, string expected)
    {
        var org = new AdoOrganization { Name = "contoso", Tenant = tenant };
        Assert.Equal(expected, AzureDevOpsProvider.SignInFix(
            new InvalidOperationException("az failed: Please run 'az login' to setup account."), org));
        Assert.Equal(expected, AzureDevOpsProvider.SignInFix(
            new HttpRequestException("Unauthorized.", null, System.Net.HttpStatusCode.Unauthorized), org));
    }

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
          "headRefName": "branch", "baseRefName": "main", "author": {"login":"alex","avatarUrl":"https://avatars.githubusercontent.com/u/42?s=32"},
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
        Assert.Equal("https://avatars.githubusercontent.com/u/42?s=32", pr.AuthorAvatarUrl);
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
        Assert.Equal("", pr.AuthorAvatarUrl);
    }

    [Fact]
    public void AzureDevOpsUsesCreatedDateAndFailedPolicies()
    {
        using var pr = JsonDocument.Parse("""
        {
          "pullRequestId": 15, "title": "Title", "sourceRefName": "refs/heads/feature",
          "targetRefName": "refs/heads/main", "creationDate": "2026-01-02T00:00:00Z",
          "mergeStatus": "succeeded", "createdBy": {"displayName":"Alex","imageUrl":"https://dev.azure.com/contoso/_apis/GraphProfile/MemberAvatars/alex"},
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
        Assert.Equal("https://dev.azure.com/contoso/_apis/GraphProfile/MemberAvatars/alex", result.AuthorAvatarUrl);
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
        Assert.Equal(672, onHiDpi.Width);
        Assert.Equal(1092, onHiDpi.Height);
        Assert.Equal(-1200 - 336, onHiDpi.X);
        Assert.Equal(1592 - 1092 - 12, onHiDpi.Y);

        var stdBounds = new Rectangle(0, 0, 3440, 1440);
        var stdWork = new Rectangle(0, 0, 3440, 1392);
        var onStd = PopupForm.CalculatePopupBounds(stdBounds, stdWork, 96, new Point(3420, 1410));
        Assert.Equal(448, onStd.Width);
        Assert.Equal(728, onStd.Height);
        Assert.Equal(3440 - 448 - 8, onStd.X);
        Assert.Equal(1392 - 728 - 8, onStd.Y);
    }

    [Theory]
    [InlineData(96)]
    [InlineData(144)]
    public void PopupBoundsFitSmallScreens(int dpi)
    {
        var screen = new Rectangle(0, 0, 400, 640);
        var work = new Rectangle(0, 0, 400, 600);
        var margin = (int)Math.Round(8 * dpi / 96.0);
        var bounds = PopupForm.CalculatePopupBounds(screen, work, dpi, new Point(200, 620));
        Assert.Equal(new Rectangle(margin, margin, work.Width - margin * 2, work.Height - margin * 2), bounds);
    }

    [Fact]
    public void PopupBoundsIgnoreStaleAnchorFromAnotherMonitor()
    {
        var stdBounds = new Rectangle(0, 0, 3440, 1440);
        var stdWork = new Rectangle(0, 0, 3440, 1392);
        var otherMonitorTaskbarPoint = new Point(-1200, 1620);

        Assert.False(PopupForm.IsTaskbarPoint(stdBounds, stdWork, otherMonitorTaskbarPoint));
        var bounds = PopupForm.CalculatePopupBounds(stdBounds, stdWork, 96, otherMonitorTaskbarPoint);
        Assert.Equal(new Rectangle(3440 - 448 - 8, 1392 - 728 - 8, 448, 728), bounds);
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
        Assert.All(result.PullRequests, pr => Assert.Contains(pr.Role, new[] { "author", "reviewer" }));
        if (Environment.GetEnvironmentVariable("PR_COMPANION_TEST_ADO_EXPECT_PRS") == "1")
            Assert.NotEmpty(result.PullRequests);
    }

    [Fact]
    public void GitHubReviewerParsingClassifiesDirectTeamAndMyVote()
    {
        using var teamDoc = JsonDocument.Parse("""
        {
          "number": 44, "title": "Rotate signing keys", "url": "https://github.com/acme/repo/pull/44",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "MERGEABLE", "mergeStateStatus": "BLOCKED", "reviewDecision": "REVIEW_REQUIRED",
          "headRefName": "keys", "baseRefName": "main", "author": {"login":"sam"},
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[
            {"requestedReviewer":{"__typename":"Team","name":"Platform Security","slug":"platform-security","combinedSlug":"acme/platform-security"}}
          ]},
          "latestReviews": {"nodes":[{"author":{"login":"alex"}, "state":"COMMENTED"}]},
          "commits": {"nodes":[]}
        }
        """);
        var teamPr = GitHubProvider.ParsePullRequest(teamDoc.RootElement, "github.com", "alex", "reviewer", "alex");
        Assert.Equal("reviewer", teamPr.Role);
        Assert.Equal("group", teamPr.ReviewAssignment);
        Assert.Equal(["Platform Security"], teamPr.RequestedGroups);
        Assert.Equal("commented", teamPr.MyVote);

        using var directDoc = JsonDocument.Parse("""
        {
          "number": 45, "title": "Fix cache", "url": "https://github.com/acme/repo/pull/45",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN", "reviewDecision": "APPROVED",
          "headRefName": "cache", "baseRefName": "main", "author": {"login":"sam"},
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[
            {"requestedReviewer":{"__typename":"User","login":"Alex"}},
            {"requestedReviewer":{"__typename":"Team","name":"Core","slug":"core","combinedSlug":"acme/core"}}
          ]},
          "latestReviews": {"nodes":[{"author":{"login":"alex"}, "state":"APPROVED"}]},
          "commits": {"nodes":[]}
        }
        """);
        var directPr = GitHubProvider.ParsePullRequest(directDoc.RootElement, "github.com", "alex", "reviewer", "alex");
        Assert.Equal("direct", directPr.ReviewAssignment);
        Assert.Equal(["Core"], directPr.RequestedGroups);
        Assert.Equal("approved", directPr.MyVote);
    }

    [Fact]
    public void AzureDevOpsExtractsContainerGroupsAndParsesTeamsAndIdentityPicker()
    {
        var g1 = "11111111-1111-1111-1111-111111111111";
        var g2 = "22222222-2222-2222-2222-222222222222";
        var u1 = "33333333-3333-3333-3333-333333333333";
        using var pr1 = JsonDocument.Parse($$"""
        {
          "reviewers": [
            {"id":"{{u1}}","displayName":"Alex","isContainer":false,"votedFor":[{"id":"{{g1}}","displayName":"[Proj]\\DevProd","isContainer":true}]},
            {"id":"{{g2}}","displayName":"Core Reviewers","isContainer":true}
          ]
        }
        """);
        using var pr2 = JsonDocument.Parse($$"""
        {
          "reviewers": [
            {"id":"{{g1}}","displayName":"[Proj]\\DevProd","isContainer":true}
          ]
        }
        """);
        var extracted = AzureDevOpsProvider.ExtractContainerGroups([pr1.RootElement, pr2.RootElement]);
        Assert.Equal(2, extracted.Count);
        Assert.Equal(g1, extracted[0].Id);
        Assert.Equal("pr", extracted[0].Source);
        Assert.Equal(g2, extracted[1].Id);
        Assert.Equal("pr", extracted[1].Source);

        using var teamsDoc = JsonDocument.Parse($$"""
        {"value":[{"id":"{{g1}}","name":"DevProd Team","projectName":"OS"}]}
        """);
        var teams = AzureDevOpsProvider.ParseTeams(teamsDoc.RootElement);
        var team = Assert.Single(teams);
        Assert.Equal(g1, team.Id);
        Assert.Equal("DevProd Team", team.Name);
        Assert.Equal("OS", team.Email);
        Assert.Equal("team", team.Source);

        using var pickerDoc = JsonDocument.Parse($$"""
        {
          "results": [{
            "identities": [
              {"localId":"00000000-0000-0000-0000-000000000000","displayName":"Unmaterialized AAD Group","mail":"unmat@contoso.com"},
              {"localId":"{{g1}}","displayName":"DevProd Security Group","mail":""},
              {"localId":"{{g2}}","displayName":"[OS]\\Build","signInAddress":"build@contoso.com"}
            ]
          }]
        }
        """);
        var searched = AzureDevOpsProvider.ParseIdentityPickerGroups(pickerDoc.RootElement);
        Assert.Equal(2, searched.Count);
        Assert.Equal(g1, searched[0].Id);
        Assert.Null(searched[0].Email);
        Assert.Equal(g2, searched[1].Id);
        Assert.Equal("build@contoso.com", searched[1].Email);

        Assert.Equal("https://dev.azure.com/contoso/_apis/IdentityPicker/Identities", AzureDevOpsProvider.IdentityPickerUrl("contoso"));
        using var reqDoc = JsonDocument.Parse(JsonSerializer.Serialize(AzureDevOpsProvider.BuildIdentityPickerRequest("Kernel Security")));
        var scopes = reqDoc.RootElement.GetProperty("operationScopes").EnumerateArray().Select(e => e.GetString()!).ToArray();
        Assert.Equal(["ims"], scopes);
    }

    [Fact]
    public void ReviewerGroupSettingsAddUpdateAndRemoveByOrg()
    {
        var g1 = "11111111-1111-1111-1111-111111111111";
        var settings = new AppSettings { Organizations = [new AdoOrganization { Name = "contoso" }] };
        Program.AddReviewerGroup(settings, "CONTOSO", g1, "DevProd", "devprod@contoso.com");
        Program.AddReviewerGroup(settings, "contoso", g1, "DevProd Updated", "");
        Assert.Throws<InvalidOperationException>(() =>
            Program.AddReviewerGroup(settings, "contoso", "not-a-guid", "Invalid", ""));
        var group = Assert.Single(settings.Organizations[0].ReviewerGroups);
        Assert.Equal(g1, group.Id);
        Assert.Equal("DevProd Updated", group.Name);

        Program.RemoveReviewerGroup(settings, "contoso", g1.ToUpperInvariant());
        Assert.Empty(settings.Organizations[0].ReviewerGroups);
    }

    [Fact]
    public void GitHubSlimRollupParsingMarksDetailsUnloaded()
    {
        using var failedDoc = JsonDocument.Parse("""
        {
          "number": 71, "title": "Slim review PR", "url": "https://github.com/acme/repo/pull/71",
          "updatedAt": "2026-01-02T00:00:00Z", "isDraft": false,
          "mergeable": "MERGEABLE", "mergeStateStatus": "UNSTABLE", "reviewDecision": "REVIEW_REQUIRED",
          "headRefName": "feat", "baseRefName": "main", "author": {"login":"sam"},
          "repository": {"name":"repo", "nameWithOwner":"acme/repo", "url":"https://github.com/acme/repo", "owner":{"login":"acme"}},
          "reviewRequests": {"nodes":[{"requestedReviewer":{"__typename":"User","login":"alex"}}]},
          "latestReviews": {"nodes":[]},
          "commits": {"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]}
        }
        """);
        var pr = GitHubProvider.ParsePullRequest(failedDoc.RootElement, "github.com", "alex", "reviewer", "alex");
        Assert.False(pr.DetailsLoaded);
        Assert.Equal("github.com", pr.Host);
        Assert.Equal("failure", pr.Checks.State);
        Assert.Equal(0, pr.Checks.Total);
        Assert.Empty(pr.Checks.Items);

        using var pendingDoc = JsonDocument.Parse("""
        {
          "commits": {"nodes":[{"commit":{"statusCheckRollup":{"state":"PENDING"}}}]}
        }
        """);
        Assert.Equal("pending", GitHubProvider.ParseChecks(pendingDoc.RootElement, detailed: false).State);
    }

    [Fact]
    public void AzureDevOpsParsePoliciesAndChecksSeparatesBuildsAndPolicies()
    {
        using var policiesDoc = JsonDocument.Parse("""
        {
          "value": [
            {"status":"approved","configuration":{"type":{"displayName":"Minimum number of reviewers"}}},
            {"status":"rejected","configuration":{"type":{"displayName":"Build"}}},
            {"status":"running","configuration":{"type":{"displayName":"Build"}}}
          ]
        }
        """);
        var (policies, checks) = AzureDevOpsProvider.ParsePoliciesAndChecks(policiesDoc.RootElement);
        Assert.NotNull(policies);
        Assert.Equal(3, policies.Count);
        Assert.Equal("failure", checks.State);
        Assert.Equal(2, checks.Total);
        Assert.Equal(1, checks.Failed);
        Assert.Equal(0, checks.Passed);
    }
}
