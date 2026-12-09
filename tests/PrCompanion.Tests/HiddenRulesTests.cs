using System.Text.Json;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class HiddenRulesTests
{
    private static PullRequest MakePr(
        string provider = "ado",
        string account = "microsoft",
        string role = "reviewer",
        string author = "GitTrain Service",
        string? authorId = "guid-bot-1",
        string? authorUniqueName = "gittrain@contoso.com",
        string repoUrl = "https://dev.azure.com/microsoft/OS/_git/os.2020") => new(
            Provider: provider,
            Account: account,
            Key: $"{provider}/{account}/{author}/1",
            Url: $"{repoUrl}/pullrequest/1",
            RepoUrl: repoUrl,
            ChecksUrl: $"{repoUrl}/pullrequest/1",
            Org: "OS",
            Repo: "os.2020",
            Number: 1,
            Role: role,
            Author: author,
            Title: "Automated merge",
            Head: "gittrain/merge",
            Base: "main",
            Updated: DateTimeOffset.UtcNow,
            DateLabel: "now",
            Review: "pending",
            Draft: false,
            Conflicts: false,
            MergeReady: false,
            Unresolved: 0,
            Checks: new Checks("none", 0, 0, 0, []),
            Reviewers: [],
            AuthorId: authorId,
            AuthorUniqueName: authorUniqueName);

    [Fact]
    public void ExactAuthorRuleMatchesByIdUniqueNameOrDisplayNameWithinAccount()
    {
        var rule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "author",
            Match = "exact",
            Scope = "all",
            Provider = "ado",
            Account = "microsoft",
            Value = "GitTrain Service",
            Label = "GitTrain Service",
            AuthorId = "guid-bot-1",
            AuthorUniqueName = "gittrain@contoso.com",
        });

        var rules = new[] { rule };

        // Matches by display name on both tabs
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(role: "reviewer"), rules));
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(role: "author"), rules));

        // Matches renamed display name via AuthorId
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(author: "GitTrain v2", authorId: "guid-bot-1", authorUniqueName: "other@contoso.com"), rules));

        // Matches via AuthorUniqueName (email) when ID is missing
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(author: "Renamed Bot", authorId: null, authorUniqueName: "GITTRAIN@CONTOSO.COM"), rules));

        // Does not bleed across accounts or providers
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(account: "other-org"), rules));
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(provider: "github", account: "microsoft"), rules));
    }

    [Fact]
    public void ContainsAuthorRuleMatchesReviewTabByNameOrEmailAndNeverHidesMine()
    {
        var allAccountsRule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "author",
            Match = "contains",
            Scope = "all", // Normalization forces review-only for contains
            Provider = "",
            Value = "gittrain",
            Label = "gittrain",
        });

        Assert.Equal("review", allAccountsRule.Scope);

        // Matches display name or email on review tab across providers
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(provider: "ado", role: "reviewer", author: "GitTrain Service", authorUniqueName: "bot@contoso.com"), [allAccountsRule]));
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(provider: "ado", role: "reviewer", author: "Automation Bot", authorUniqueName: "gittrain-svc@contoso.com"), [allAccountsRule]));
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(provider: "github", account: "monil-patel", role: "reviewer", author: "gittrain-bot"), [allAccountsRule]));

        // Never hides authored PRs
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(role: "author", author: "GitTrain Service"), [allAccountsRule]));

        // Scoped contains rule restricts to matching provider/account
        var scopedRule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "author",
            Match = "contains",
            Scope = "review",
            Provider = "ado",
            Account = "microsoft",
            Value = "gittrain",
            Label = "gittrain",
        });
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(provider: "ado", account: "microsoft", role: "reviewer"), [scopedRule]));
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(provider: "ado", account: "contoso", role: "reviewer"), [scopedRule]));
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(provider: "github", account: "microsoft", role: "reviewer"), [scopedRule]));
    }

    [Fact]
    public void RepositoryRuleMatchesExactUrlAcrossAccountsWithoutMatchingOtherHosts()
    {
        var rule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "repository",
            Match = "exact",
            Scope = "all",
            Provider = "ado",
            Value = "https://dev.azure.com/microsoft/OS/_git/os.2020/",
            Label = "OS/os.2020",
        });

        Assert.Equal("https://dev.azure.com/microsoft/OS/_git/os.2020", rule.Value);
        Assert.True(HiddenRuleMatcher.IsHidden(MakePr(account: "other", repoUrl: "https://dev.azure.com/microsoft/OS/_git/os.2020"), [rule]));
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(repoUrl: "https://dev.azure.com/contoso/OS/_git/os.2020"), [rule]));
        Assert.False(HiddenRuleMatcher.IsHidden(MakePr(provider: "github", repoUrl: "https://github.com/microsoft/os.2020"), [rule]));
    }

    [Fact]
    public void SettingsStoreMutateReloadsLatestDiskStateAndPreservesHiddenRules()
    {
        var dir = Path.Combine(Path.GetTempPath(), "PrCompanion.Tests." + Guid.NewGuid().ToString("N"));
        var path = Path.Combine(dir, "settings.json");
        try
        {
            var store = new SettingsStore(path);
            var initial = new AppSettings();
            initial.Organizations.Add(new AdoOrganization { Name = "org-one" });
            store.Save(initial);

            // Simulate another process updating Organizations on disk before Mutate adds a HiddenRule
            var external = store.Load();
            external.Organizations.Add(new AdoOrganization { Name = "org-two" });
            store.Save(external);

            var updated = store.Mutate(s =>
            {
                s.HiddenRules.Add(new HiddenRule
                {
                    Type = "author",
                    Match = "contains",
                    Scope = "review",
                    Provider = "ado",
                    Account = "org-one",
                    Value = "GitTrain",
                    Label = "GitTrain",
                });
            });

            Assert.Equal(2, updated.Organizations.Count);
            Assert.Single(updated.HiddenRules);
            Assert.Equal("GitTrain", updated.HiddenRules[0].Value);

            var reloaded = store.Load();
            Assert.Equal(2, reloaded.Organizations.Count);
            Assert.Single(reloaded.HiddenRules);
            Assert.Equal("review", reloaded.HiddenRules[0].Scope);
        }
        finally
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task AdoReviewPagingSkipsHiddenFloodAndFillsVisibleCap()
    {
        var all = new List<JsonElement>();
        for (var i = 1; i <= 290; i++)
        {
            var isBot = i <= 250;
            var json = JsonSerializer.Serialize(new
            {
                pullRequestId = i,
                title = isBot ? $"GitTrain merge {i}" : $"Real PR {i}",
                createdBy = new
                {
                    id = isBot ? "bot-guid" : $"dev-{i}",
                    displayName = isBot ? "GitTrain Service" : $"Dev {i}",
                    uniqueName = isBot ? "gittrain@contoso.com" : $"dev{i}@contoso.com",
                },
                repository = new
                {
                    name = "os.2020",
                    webUrl = "https://dev.azure.com/microsoft/OS/_git/os.2020",
                    project = new { name = "OS" },
                },
            });
            all.Add(JsonDocument.Parse(json).RootElement.Clone());
        }

        var rules = new[]
        {
            HiddenRuleMatcher.Normalize(new HiddenRule
            {
                Type = "author",
                Match = "contains",
                Scope = "review",
                Provider = "ado",
                Account = "microsoft",
                Value = "gittrain",
                Label = "gittrain",
            }),
        };

        var org = new AdoOrganization { Name = "microsoft" };
        var calls = 0;
        var (items, truncated) = await AzureDevOpsProvider.CollectReviewPagesAsync(
            (skip, top) =>
            {
                calls++;
                return Task.FromResult(all.Skip(skip).Take(top).ToArray());
            },
            visibleCap: 100,
            rawScanLimit: 500,
            isSelfAuthored: pr => pr.GetProperty("createdBy").GetProperty("id").GetString() == "me-guid",
            isHidden: pr => AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules));

        Assert.Equal(3, calls);
        var visible = items.Count(pr => !AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules));
        Assert.Equal(40, visible);
        Assert.Equal(290, items.Count);
        Assert.False(truncated);
    }

    [Fact]
    public async Task AdoReviewPagingStopsAtScanLimitAndPreservesPartialPagesOnError()
    {
        var org = new AdoOrganization { Name = "microsoft" };
        var rule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "author",
            Match = "contains",
            Scope = "review",
            Provider = "ado",
            Account = "microsoft",
            Value = "gittrain",
            Label = "gittrain",
        });
        var rules = new[] { rule };

        static JsonElement MakeBot(int id) => JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            pullRequestId = id,
            createdBy = new { id = "bot-guid", displayName = "GitTrain", uniqueName = "gittrain@contoso.com" },
            repository = new { name = "os", webUrl = "https://dev.azure.com/microsoft/OS/_git/os", project = new { name = "OS" } },
        })).RootElement.Clone();

        // 1) All PRs hidden -> stops at 500 scanned, 0 visible, Truncated = true
        var (scanItems, scanTruncated) = await AzureDevOpsProvider.CollectReviewPagesAsync(
            (skip, top) => Task.FromResult(Enumerable.Range(skip + 1, top).Select(MakeBot).ToArray()),
            visibleCap: 100,
            rawScanLimit: 500,
            isSelfAuthored: _ => false,
            isHidden: pr => AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules));

        Assert.Equal(500, scanItems.Count);
        Assert.All(scanItems, pr => Assert.True(AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules)));
        Assert.True(scanTruncated);

        // 2) Page 1 succeeds with 5 visible + 95 hidden, Page 2 throws transient HttpRequestException -> preserves Page 1
        Exception? partialError = null;
        var (partialItems, partialTruncated) = await AzureDevOpsProvider.CollectReviewPagesAsync(
            (skip, top) =>
            {
                if (skip > 0) throw new HttpRequestException("temporary 503");
                var page = new List<JsonElement>();
                for (var i = 1; i <= 5; i++)
                {
                    page.Add(JsonDocument.Parse(JsonSerializer.Serialize(new
                    {
                        pullRequestId = i,
                        createdBy = new { id = $"dev-{i}", displayName = $"Dev {i}", uniqueName = $"dev{i}@contoso.com" },
                        repository = new { name = "os", webUrl = "https://dev.azure.com/microsoft/OS/_git/os", project = new { name = "OS" } },
                    })).RootElement.Clone());
                }
                for (var i = 6; i <= 100; i++) page.Add(MakeBot(i));
                return Task.FromResult(page.ToArray());
            },
            visibleCap: 100,
            rawScanLimit: 500,
            isSelfAuthored: _ => false,
            isHidden: pr => AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules),
            onPartialPageError: ex => partialError = ex);

        Assert.Equal(100, partialItems.Count);
        Assert.Equal(5, partialItems.Count(pr => !AzureDevOpsProvider.IsRawPullRequestHidden(pr, org, "reviewer", rules)));
        Assert.NotNull(partialError);
        Assert.True(partialTruncated);
    }

    [Fact]
    public async Task GitHubReviewPagingSkipsHiddenAndSelfAuthoredPrs()
    {
        var rule = HiddenRuleMatcher.Normalize(new HiddenRule
        {
            Type = "author",
            Match = "contains",
            Scope = "review",
            Provider = "github",
            Account = "monil-patel",
            Value = "dependabot",
            Label = "dependabot",
        });

        static object MakeNode(int num, string login) => new
        {
            number = num,
            title = $"PR {num}",
            url = $"https://github.com/acme/app/pull/{num}",
            isDraft = false,
            updatedAt = DateTimeOffset.UtcNow,
            headRefName = "feat",
            baseRefName = "main",
            mergeable = "MERGEABLE",
            reviewDecision = "REVIEW_REQUIRED",
            author = new { login },
            repository = new { name = "app", url = "https://github.com/acme/app", owner = new { login = "acme" } },
            reviewRequests = new { nodes = Array.Empty<object>() },
            latestReviews = new { nodes = Array.Empty<object>() },
            reviewThreads = new { nodes = Array.Empty<object>() },
            commits = new { nodes = Array.Empty<object>() },
        };

        var page1Nodes = Enumerable.Range(1, 95).Select(i => MakeNode(i, "dependabot[bot]"))
            .Concat([MakeNode(96, "monil-patel")]) // self-authored skipped
            .Concat(Enumerable.Range(97, 4).Select(i => MakeNode(i, "alice")))
            .ToArray();
        var page2Nodes = Enumerable.Range(101, 10).Select(i => MakeNode(i, "bob")).ToArray();

        static JsonDocument WrapPage(object[] nodes, bool hasNext, string? endCursor) =>
            JsonDocument.Parse(JsonSerializer.Serialize(new
            {
                data = new
                {
                    search = new
                    {
                        pageInfo = new { hasNextPage = hasNext, endCursor },
                        nodes,
                    },
                },
            }));

        var (prs, warnings, truncated) = await GitHubProvider.CollectSearchPagesAsync(
            cursor => Task.FromResult((
                cursor is null ? WrapPage(page1Nodes, true, "cursor-2") : WrapPage(page2Nodes, false, null),
                new List<string>())),
            host: "github.com",
            label: "monil-patel",
            role: "reviewer",
            login: "monil-patel",
            maxItems: 100,
            rawScanLimit: 500,
            hiddenRules: [rule]);

        Assert.Empty(warnings);
        Assert.False(truncated);
        Assert.Equal(14, prs.Count(pr => !HiddenRuleMatcher.IsHidden(pr, [rule])));
        Assert.Equal(95, prs.Count(pr => HiddenRuleMatcher.IsHidden(pr, [rule])));
    }
}
