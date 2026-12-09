using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text.Json;

namespace PrCompanion;

internal sealed class GitHubProvider
{
    internal const int ReviewCap = 100;
    internal const int ReviewScanLimit = 500;

    private sealed record DiscoveredAccount(string Host, string Login, bool Active)
    {
        public string Id => $"github:{Host}:{Login}";
        public string Label => $"{Login} · {Host}";
    }

    private sealed record AccountOutcome(
        List<PullRequest> Prs,
        Account Account,
        string? Error,
        string? StaleMessage,
        string? Fix,
        DateTimeOffset? StaleTime,
        bool Truncated);

    private readonly ConcurrentDictionary<string, (List<PullRequest> PullRequests, DateTimeOffset Time)> cache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, int> consecutiveFailures = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, string> tokenCache = new(StringComparer.OrdinalIgnoreCase);
    private List<DiscoveredAccount>? discoveredAccounts;
    private readonly AuthorAvatars avatars = new();

    private const string AuthoredQuery = """
        query($search: String!, $after: String) {
          search(query: $search, type: ISSUE, first: 50, after: $after) {
            issueCount pageInfo { hasNextPage endCursor }
            nodes {
              ... on PullRequest {
                number title url updatedAt isDraft mergeable mergeStateStatus reviewDecision
                headRefName baseRefName author { login }
                repository { name nameWithOwner url owner { login } }
                reviewRequests(first: 100) {
                  nodes { requestedReviewer { ... on User { login } ... on Team { name } } }
                }
                latestReviews(first: 100) { nodes { author { login } state } }
                commits(last: 1) { nodes { commit { statusCheckRollup {
                  state contexts(first: 100) {
                    pageInfo { hasNextPage }
                    nodes {
                      __typename
                      ... on CheckRun { name status conclusion }
                      ... on StatusContext { context state }
                    }
                  }
                } } } }
              }
            }
          }
        }
        """;

    private const string ReviewQuery = """
        query($search: String!, $after: String) {
          search(query: $search, type: ISSUE, first: 50, after: $after) {
            issueCount pageInfo { hasNextPage endCursor }
            nodes {
              ... on PullRequest {
                number title url updatedAt isDraft mergeable mergeStateStatus reviewDecision
                headRefName baseRefName author { login avatarUrl(size: 32) }
                repository { name nameWithOwner url owner { login } }
                reviewRequests(first: 25) {
                  nodes { requestedReviewer { ... on User { login } ... on Team { name } } }
                }
                latestReviews(first: 25) { nodes { author { login } state } }
                commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
              }
            }
          }
        }
        """;

    private const string DetailsQuery = """
        query($owner: String!, $repo: String!, $number: Int!) {
          repository(owner: $owner, name: $repo) {
            pullRequest(number: $number) {
              commits(last: 1) { nodes { commit { statusCheckRollup {
                state contexts(first: 100) {
                  pageInfo { hasNextPage }
                  nodes {
                    __typename
                    ... on CheckRun { name status conclusion }
                    ... on StatusContext { context state }
                  }
                }
              } } } }
            }
          }
        }
        """;

    public async Task<ProviderResult> LoadAsync(AppSettings settings, bool force = false, bool refreshAuth = false)
    {
        var prs = new List<PullRequest>();
        var accounts = new List<Account>();
        var errors = new List<string>();
        var staleMessages = new List<string>();
        var fixes = new HashSet<string>(StringComparer.Ordinal);
        var staleTimes = new List<DateTimeOffset>();
        var truncated = false;
        if (!Cli.IsAvailable("gh"))
            return new ProviderResult(prs, accounts, new ProviderState(false, "GitHub CLI (gh) is not installed.", "winget install GitHub.cli", null, "not_installed"));

        if (refreshAuth)
        {
            discoveredAccounts = null;
            tokenCache.Clear();
        }

        var signedOut = false;
        var authSw = Stopwatch.StartNew();
        var usedCachedAuth = discoveredAccounts is { Count: > 0 };
        var fetchSw = new Stopwatch();
        try
        {
            var discovered = discoveredAccounts;
            if (discovered is null || discovered.Count == 0)
            {
                using var status = JsonDocument.Parse(await Cli.RunAsync("gh", "auth", "status", "--json", "hosts"));
                consecutiveFailures["github:status"] = 0;
                discovered = [];
                foreach (var host in status.RootElement.GetProperty("hosts").EnumerateObject())
                {
                    foreach (var entry in SelectAccounts(host.Value))
                        discovered.Add(new DiscoveredAccount(host.Name, entry.Text("login"), entry.Flag("active")));
                }
                discoveredAccounts = discovered;
            }
            authSw.Stop();

            fetchSw.Start();
            var accountTasks = discovered.Select(async entry =>
            {
                var id = entry.Id;
                var label = entry.Label;
                var enabled = !settings.DisabledAccounts.Contains(id, StringComparer.OrdinalIgnoreCase);
                if (!enabled)
                {
                    return new AccountOutcome(
                        new List<PullRequest>(),
                        new Account(id, "github", label, true, false, "Disabled"),
                        null, null, null, null, false);
                }

                try
                {
                    var (token, fromCache) = await GetTokenAsync(entry, force: false);
                    List<PullRequest> result;
                    List<string> warnings;
                    bool accountTruncated;
                    try
                    {
                        (result, warnings, accountTruncated) = await FetchAsync(entry.Host, entry.Login, label, token, settings.HiddenRules);
                    }
                    catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
                    {
                        tokenCache.TryRemove(id, out _);
                        (token, _) = await GetTokenAsync(entry, force: true);
                        (result, warnings, accountTruncated) = await FetchAsync(entry.Host, entry.Login, label, token, settings.HiddenRules);
                    }

                    cache[id] = (result, DateTimeOffset.UtcNow);
                    consecutiveFailures[id] = 0;
                    var err = warnings.Count > 0 ? $"{label}: {string.Join("; ", warnings.Distinct())}" : null;
                    var acct = new Account(id, "github", label, warnings.Count == 0, true,
                        warnings.Count == 0 ? "All repositories" : "Some GitHub data is unavailable.");
                    return new AccountOutcome(result, acct, err, null, null, null, accountTruncated);
                }
                catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception or JsonException)
                {
                    if (ex is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized })
                        tokenCache.TryRemove(id, out _);

                    var transient = Api.IsTransient(ex);
                    var hasCache = cache.TryGetValue(id, out var saved);
                    var failures = AzureDevOpsProvider.RecordFailure(consecutiveFailures, id, transient);
                    var suppressed = AzureDevOpsProvider.ShouldSuppressBanner(transient, hasCache, failures);

                    AppLog.Write("github.load.error", new
                    {
                        account = label,
                        errorType = ex.GetType().Name,
                        error = ex.Message,
                        transient,
                        consecutiveFailures = failures,
                        suppressed
                    });

                    var savedPrs = hasCache ? saved.PullRequests : new List<PullRequest>();
                    var savedTime = hasCache ? saved.Time : (DateTimeOffset?)null;
                    if (suppressed)
                    {
                        return new AccountOutcome(savedPrs, new Account(id, "github", label, true, true, "All repositories"),
                            null, $"{label}: {ex.Message}", null, savedTime, false);
                    }

                    var fix = SignInFix(ex);
                    return new AccountOutcome(savedPrs, new Account(id, "github", label, false, true, ex.Message, fix),
                        $"{label}: {ex.Message}", null, fix, savedTime, false);
                }
            }).ToArray();

            var outcomes = await Task.WhenAll(accountTasks);
            fetchSw.Stop();

            foreach (var outcome in outcomes)
            {
                prs.AddRange(outcome.Prs);
                accounts.Add(outcome.Account);
                if (outcome.Error is not null) errors.Add(outcome.Error);
                if (outcome.StaleMessage is not null) staleMessages.Add(outcome.StaleMessage);
                if (outcome.Fix is not null) fixes.Add(outcome.Fix);
                if (outcome.StaleTime is { } st) staleTimes.Add(st);
                if (outcome.Truncated) truncated = true;
            }

            AppLog.Write("github.load.timing", new
            {
                authMs = authSw.ElapsedMilliseconds,
                fetchMs = fetchSw.ElapsedMilliseconds,
                usedCachedAuth,
                accountCount = discovered.Count,
                authoredCount = prs.Count(p => p.Role == "author"),
                reviewCount = prs.Count(p => p.Role == "reviewer"),
                truncated
            });
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException or TimeoutException or JsonException)
        {
            signedOut = ex.Message.Contains("not logged into", StringComparison.OrdinalIgnoreCase);
            var cachedEntries = cache.Where(c => !settings.DisabledAccounts.Contains(c.Key, StringComparer.OrdinalIgnoreCase)).ToList();
            foreach (var (_, saved) in cachedEntries)
            {
                prs.AddRange(saved.PullRequests);
                staleTimes.Add(saved.Time);
            }
            if (!signedOut)
            {
                var transient = Api.IsTransient(ex);
                var failures = AzureDevOpsProvider.RecordFailure(consecutiveFailures, "github:status", transient);
                var suppressed = AzureDevOpsProvider.ShouldSuppressBanner(transient, cachedEntries.Count > 0, failures);
                AppLog.Write("github.load.error", new
                {
                    account = "status",
                    errorType = ex.GetType().Name,
                    error = ex.Message,
                    transient,
                    consecutiveFailures = failures,
                    suppressed
                });
                if (suppressed)
                {
                    staleMessages.Add($"GitHub accounts: {ex.Message}");
                    foreach (var (id, _) in cachedEntries)
                    {
                        var parts = id.Split(':', 3);
                        var label = parts.Length == 3 ? $"{parts[2]} · {parts[1]}" : id;
                        accounts.Add(new Account(id, "github", label, true, true, "All repositories"));
                    }
                }
                else
                {
                    errors.Add($"GitHub accounts: {ex.Message}");
                    var fix = SignInFix(ex);
                    if (fix is not null) fixes.Add(fix);
                }
            }
        }
        var noAccounts = accounts.Count == 0 && (errors.Count == 0 || signedOut);
        if (noAccounts)
            return new ProviderResult(prs, accounts, new ProviderState(false, "No GitHub accounts are signed in.", "gh auth login",
                staleTimes.Count > 0 ? staleTimes.Min() : null, "signed_out", truncated));
        if (errors.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(false, string.Join(" ", errors),
                fixes.Count > 0 ? string.Join(" && ", fixes) : null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "error", truncated));
        if (staleMessages.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(true, string.Join(" ", staleMessages), null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "stale", truncated));
        return new ProviderResult(prs, accounts, new ProviderState(true, Status: "ready", Truncated: truncated));
    }

    public async Task<PrDetails> LoadDetailsAsync(string host, string accountLabel, string owner, string repo, int number)
    {
        var entry = FindAccountForDetails(host, accountLabel);
        var endpoint = GraphQlEndpoint(entry.Host);
        var (token, fromCache) = await GetTokenAsync(entry, force: false);
        JsonDocument document;
        try
        {
            (document, _) = await Api.GraphQlAsync(endpoint, token, DetailsQuery, new { owner, repo, number });
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
        {
            tokenCache.TryRemove(entry.Id, out _);
            (token, _) = await GetTokenAsync(entry, force: true);
            (document, _) = await Api.GraphQlAsync(endpoint, token, DetailsQuery, new { owner, repo, number });
        }
        using (document)
        {
            var prEl = document.RootElement.GetProperty("data").GetProperty("repository").GetProperty("pullRequest");
            if (prEl.ValueKind != JsonValueKind.Object)
                throw new InvalidOperationException("GitHub pull request was not found.");
            return new PrDetails(ParseChecks(prEl, detailed: true));
        }
    }

    private DiscoveredAccount FindAccountForDetails(string host, string accountLabel)
    {
        var accounts = discoveredAccounts ?? [];
        var byLabel = accounts.FirstOrDefault(a => a.Label.Equals(accountLabel, StringComparison.OrdinalIgnoreCase));
        if (byLabel is not null) return byLabel;

        var parts = accountLabel.Split(" · ", 2, StringSplitOptions.TrimEntries);
        var login = parts.Length == 2 ? parts[0] : "";
        var resolvedHost = !string.IsNullOrWhiteSpace(host) ? host : (parts.Length == 2 ? parts[1] : "github.com");
        if (login.Length > 0)
        {
            var exact = accounts.FirstOrDefault(a =>
                a.Host.Equals(resolvedHost, StringComparison.OrdinalIgnoreCase) &&
                a.Login.Equals(login, StringComparison.OrdinalIgnoreCase));
            if (exact is not null) return exact;
            return new DiscoveredAccount(resolvedHost, login, Active: true);
        }

        return accounts.FirstOrDefault(a => a.Host.Equals(resolvedHost, StringComparison.OrdinalIgnoreCase))
            ?? new DiscoveredAccount(resolvedHost, "", Active: true);
    }

    private async Task<(string Token, bool FromCache)> GetTokenAsync(DiscoveredAccount account, bool force)
    {
        if (!force && tokenCache.TryGetValue(account.Id, out var cached) && !string.IsNullOrEmpty(cached))
            return (cached, true);
        var token = await Cli.RunAsync("gh", TokenArguments(account.Host, account.Login, account.Active));
        if (!string.IsNullOrWhiteSpace(token)) tokenCache[account.Id] = token;
        return (token, false);
    }

    internal static string GraphQlEndpoint(string host)
    {
        var apiHost = host.Equals("github.com", StringComparison.OrdinalIgnoreCase) ? "api.github.com"
            : host.EndsWith(".ghe.com", StringComparison.OrdinalIgnoreCase) ? $"api.{host}" : host;
        return $"https://{apiHost}/{(apiHost == host ? "api/" : "")}graphql";
    }

    internal static string? SignInFix(Exception error)
    {
        var requiresSignIn = error is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized }
            || error is InvalidOperationException && (
                error.Message.Contains("gh auth login", StringComparison.OrdinalIgnoreCase)
                || error.Message.Contains("not logged into", StringComparison.OrdinalIgnoreCase));
        return requiresSignIn ? "gh auth login" : null;
    }

    internal static IEnumerable<JsonElement> SelectAccounts(JsonElement host) =>
        host.EnumerateArray().Where(a => !string.IsNullOrEmpty(a.Text("login")))
            .GroupBy(a => a.Text("login"), StringComparer.OrdinalIgnoreCase).Select(g => g.OrderByDescending(a => a.Flag("active")).First());

    internal static string[] TokenArguments(string host, string login, bool active) => active || string.IsNullOrEmpty(login)
        ? ["auth", "token", "--hostname", host]
        : ["auth", "token", "--hostname", host, "--user", login];

    private async Task<(List<PullRequest> PullRequests, List<string> Warnings, bool Truncated)> FetchAsync(
        string host, string login, string label, string token, IReadOnlyList<HiddenRule>? hiddenRules = null)
    {
        var rules = hiddenRules ?? [];
        var endpoint = GraphQlEndpoint(host);

        var authoredTask = FetchSearchAsync(endpoint, token, AuthoredQuery, $"is:pr is:open author:{login}", host, label, "author", login, maxItems: null, rules);
        var reviewTask = FetchSearchAsync(endpoint, token, ReviewQuery, $"is:pr is:open review-requested:{login}", host, label, "reviewer", login, maxItems: ReviewCap, rules);
        await Task.WhenAll(authoredTask, reviewTask);

        var (authored, authoredWarnings, _) = authoredTask.Result;
        var (reviews, reviewWarnings, reviewTruncated) = reviewTask.Result;
        var authoredKeys = new HashSet<string>(authored.Select(p => p.Key), StringComparer.OrdinalIgnoreCase);

        var prs = new List<PullRequest>(authored.Count + reviews.Count);
        prs.AddRange(authored);
        foreach (var pr in reviews)
        {
            if (authoredKeys.Contains(pr.Key) || pr.Author.Equals(login, StringComparison.OrdinalIgnoreCase)) continue;
            prs.Add(pr);
        }

        var warnings = new List<string>(authoredWarnings.Count + reviewWarnings.Count);
        warnings.AddRange(authoredWarnings);
        warnings.AddRange(reviewWarnings);
        prs = await avatars.LoadAsync(prs, token, $"github:{host}:{login}", host,
            skip: pr => HiddenRuleMatcher.IsHidden(pr, rules));
        return (prs, warnings, reviewTruncated);
    }

    internal static async Task<(List<PullRequest> PullRequests, List<string> Warnings, bool Truncated)> CollectSearchPagesAsync(
        Func<string?, Task<(JsonDocument Document, List<string> Warnings)>> fetchPage,
        string host, string label, string role, string login,
        int? maxItems, int rawScanLimit, IReadOnlyList<HiddenRule> hiddenRules)
    {
        var prs = new List<PullRequest>();
        var warnings = new List<string>();
        var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string? cursor = null;
        bool more;
        var truncated = false;
        var visibleCount = 0;
        var scanned = 0;
        do
        {
            JsonDocument document;
            List<string> pageWarnings;
            try
            {
                (document, pageWarnings) = await fetchPage(cursor);
            }
            catch (Exception ex) when (maxItems is not null && cursor is not null && Api.IsTransient(ex))
            {
                warnings.Add(ex.Message);
                truncated = true;
                break;
            }
            using var doc = document;
            warnings.AddRange(pageWarnings);
            var search = doc.RootElement.GetProperty("data").GetProperty("search");
            if (search.ValueKind != JsonValueKind.Object)
                throw new InvalidOperationException("GitHub did not return pull request search results.");
            var issueCount = search.Number("issueCount");
            if (maxItems is null && issueCount > 1000)
                throw new InvalidOperationException("GitHub search exceeds its 1,000-result limit.");

            var hitVisibleLimit = false;
            foreach (var node in search.Array("nodes"))
            {
                if (maxItems is not null && scanned >= rawScanLimit)
                {
                    truncated = true;
                    break;
                }
                scanned++;
                if (node.ValueKind != JsonValueKind.Object || !node.TryGetProperty("repository", out var repo)
                    || repo.ValueKind != JsonValueKind.Object || !DateTimeOffset.TryParse(node.Text("updatedAt"), out _))
                {
                    warnings.Add("A pull request could not be loaded.");
                    continue;
                }

                var parsed = ParsePullRequest(node, host, label, role, login);
                if (!seenKeys.Add(parsed.Key)) continue;

                if (maxItems is int cap)
                {
                    if (role == "reviewer" && parsed.Author.Equals(login, StringComparison.OrdinalIgnoreCase))
                        continue;

                    var hidden = HiddenRuleMatcher.IsHidden(parsed, hiddenRules);
                    if (!hidden)
                    {
                        if (visibleCount >= cap)
                        {
                            truncated = true;
                            hitVisibleLimit = true;
                            break;
                        }
                        visibleCount++;
                    }
                }

                prs.Add(parsed);
            }

            if (!search.TryGetProperty("pageInfo", out var page) || page.ValueKind != JsonValueKind.Object
                || !page.TryGetProperty("hasNextPage", out var hasNextPage)
                || hasNextPage.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                throw new InvalidOperationException("GitHub did not return valid pagination information.");
            more = page.Flag("hasNextPage");

            if (hitVisibleLimit) break;
            if (maxItems is int limit && visibleCount >= limit)
            {
                if (more) truncated = true;
                break;
            }
            if (maxItems is not null && scanned >= rawScanLimit)
            {
                if (more) truncated = true;
                break;
            }

            cursor = page.Text("endCursor");
            if (more && string.IsNullOrEmpty(cursor)) throw new InvalidOperationException("GitHub did not return a continuation cursor.");
        } while (more);
        return (prs, warnings, truncated);
    }

    private static Task<(List<PullRequest> PullRequests, List<string> Warnings, bool Truncated)> FetchSearchAsync(
        string endpoint, string token, string query, string searchQuery, string host, string label, string role, string login,
        int? maxItems, IReadOnlyList<HiddenRule> hiddenRules) =>
        CollectSearchPagesAsync(
            cursor => Api.GraphQlAsync(endpoint, token, query, new { search = searchQuery, after = cursor }),
            host, label, role, login, maxItems, ReviewScanLimit, hiddenRules);

    internal static PullRequest ParsePullRequest(JsonElement pr, string host, string account, string role = "author", string? currentLogin = null)
    {
        var repo = pr.GetProperty("repository");
        var number = pr.Number("number");
        var fullName = repo.Text("nameWithOwner");
        var url = pr.Text("url");
        var votes = new Dictionary<string, Reviewer>(StringComparer.OrdinalIgnoreCase);
        string? myVote = null;
        foreach (var item in pr.GetProperty("latestReviews").Array("nodes"))
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("author", out var author) || author.ValueKind != JsonValueKind.Object) continue;
            var name = author.Text("login");
            var vote = item.Text("state") switch { "APPROVED" => "approved", "CHANGES_REQUESTED" => "changes", "COMMENTED" => "commented", _ => null };
            if (name.Length > 0)
            {
                votes[name] = new Reviewer(name, vote);
                if (role == "reviewer" && currentLogin is not null && name.Equals(currentLogin, StringComparison.OrdinalIgnoreCase))
                    myVote = vote;
            }
        }
        var isDirectRequest = false;
        var requestedTeams = new List<string>();
        foreach (var item in pr.GetProperty("reviewRequests").Array("nodes"))
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("requestedReviewer", out var reviewer) || reviewer.ValueKind != JsonValueKind.Object) continue;
            var userLogin = reviewer.Text("login");
            var teamName = reviewer.Text("name");
            var name = userLogin.Length > 0 ? userLogin : teamName;
            if (name.Length > 0) votes[name] = new Reviewer(name, null);
            if (role == "reviewer")
            {
                if (currentLogin is not null && userLogin.Equals(currentLogin, StringComparison.OrdinalIgnoreCase))
                    isDirectRequest = true;
                else if (userLogin.Length == 0 && teamName.Length > 0 && !requestedTeams.Contains(teamName, StringComparer.OrdinalIgnoreCase))
                    requestedTeams.Add(teamName);
            }
        }
        var hasContexts = HasCheckContexts(pr);
        var checks = ParseChecks(pr, detailed: hasContexts);
        var detailsLoaded = role != "reviewer" || hasContexts;
        var review = pr.Text("reviewDecision") switch { "APPROVED" => "approved", "CHANGES_REQUESTED" => "changes", "REVIEW_REQUIRED" => "pending", _ => "unknown" };
        var reviewAssignment = role == "reviewer" ? (isDirectRequest || requestedTeams.Count == 0 ? "direct" : "group") : null;
        var requestedGroups = role == "reviewer" && requestedTeams.Count > 0 ? requestedTeams : null;
        return new PullRequest("github", account, $"gh/{host}/{fullName}/{number}", url, repo.Text("url"), $"{url}/checks",
            repo.GetProperty("owner").Text("login"), repo.Text("name"), number, role, pr.GetProperty("author").Text("login"),
            pr.Text("title"), pr.Text("headRefName"), pr.Text("baseRefName"), DateTimeOffset.Parse(pr.Text("updatedAt")),
            "Updated", review, pr.Flag("isDraft"), pr.Text("mergeable") == "CONFLICTING", pr.Text("mergeStateStatus") == "CLEAN",
            0, checks, votes.Values.ToList(), null, reviewAssignment, requestedGroups, myVote,
            DetailsLoaded: detailsLoaded, Host: host, AuthorAvatarUrl: pr.GetProperty("author").Text("avatarUrl"));
    }

    private static bool TryGetRollup(JsonElement pr, out JsonElement rollup)
    {
        rollup = default;
        if (!pr.TryGetProperty("commits", out var commitsEl) || commitsEl.ValueKind != JsonValueKind.Object) return false;
        var commits = commitsEl.Array("nodes").ToArray();
        return commits.Length > 0
            && commits[0].ValueKind == JsonValueKind.Object
            && commits[0].TryGetProperty("commit", out var commit) && commit.ValueKind == JsonValueKind.Object
            && commit.TryGetProperty("statusCheckRollup", out rollup) && rollup.ValueKind == JsonValueKind.Object;
    }

    private static bool HasCheckContexts(JsonElement pr) =>
        TryGetRollup(pr, out var rollup) && rollup.TryGetProperty("contexts", out var contexts) && contexts.ValueKind == JsonValueKind.Object;

    internal static Checks ParseChecks(JsonElement pr, bool detailed)
    {
        if (!TryGetRollup(pr, out var rollup)) return Summarize([]);

        if (detailed && rollup.TryGetProperty("contexts", out var contexts) && contexts.ValueKind == JsonValueKind.Object)
        {
            var checks = new List<CheckItem>();
            if (contexts.TryGetProperty("pageInfo", out var pageInfo) && pageInfo.ValueKind == JsonValueKind.Object && !pageInfo.Flag("hasNextPage"))
            {
                foreach (var context in contexts.Array("nodes"))
                {
                    if (context.ValueKind != JsonValueKind.Object) { checks.Add(new CheckItem("Unavailable check", "unknown")); continue; }
                    var isRun = context.Text("__typename") == "CheckRun";
                    var raw = isRun ? (context.Text("status") == "COMPLETED" ? context.Text("conclusion") : "PENDING") : context.Text("state");
                    var state = raw switch
                    {
                        "SUCCESS" or "NEUTRAL" or "SKIPPED" => "success",
                        "FAILURE" or "ERROR" or "TIMED_OUT" or "CANCELLED" or "ACTION_REQUIRED" or "STARTUP_FAILURE" => "failure",
                        "PENDING" or "EXPECTED" or "QUEUED" or "IN_PROGRESS" or "WAITING" or "REQUESTED" => "pending",
                        _ => "unknown"
                    };
                    checks.Add(new CheckItem(isRun ? context.Text("name") : context.Text("context"), state));
                }
            }
            return Summarize(checks);
        }

        var rollupState = rollup.Text("state") switch
        {
            "SUCCESS" => "success",
            "FAILURE" or "ERROR" => "failure",
            "PENDING" or "EXPECTED" => "pending",
            _ => "unknown"
        };
        return new Checks(rollupState, 0, 0, 0, []);
    }

    internal static Checks Summarize(List<CheckItem> items)
    {
        var failed = items.Count(c => c.State == "failure");
        var passed = items.Count(c => c.State == "success");
        var state = failed > 0 ? "failure" : items.Count == 0 || items.Any(c => c.State == "unknown") ? "unknown"
            : passed == items.Count ? "success" : "pending";
        return new Checks(state, items.Count, failed, passed, items);
    }
}
