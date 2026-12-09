using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text.Json;

namespace PrCompanion;

internal sealed class AzureDevOpsProvider
{
    internal const int TransientBannerThreshold = 3;
    internal const int ReviewCap = 100;
    internal const int ReviewScanLimit = 500;
    private const int ReviewPageSize = 100;
    private const int MaxConcurrentGroupQueries = 3;
    internal static readonly TimeSpan TokenRefreshBuffer = TimeSpan.FromMinutes(5);

    private sealed record OrgOutcome(
        List<PullRequest> Prs,
        Account Account,
        string? Error,
        string? StaleMessage,
        string? Fix,
        DateTimeOffset? StaleTime,
        bool Truncated);

    private readonly ConcurrentDictionary<string, (List<PullRequest> PullRequests, DateTimeOffset Time)> cache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, (string Token, DateTimeOffset ExpiresAt)> tokenCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, string> identityCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, int> consecutiveFailures = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, List<AdoReviewerGroupSuggestion>> suggestedGroupsCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly AuthorAvatars avatars = new();

    public async Task<ProviderResult> LoadAsync(AppSettings settings, bool force = false, bool refreshAuth = false)
    {
        var prs = new List<PullRequest>();
        var accounts = new List<Account>();
        var errors = new List<string>();
        var staleMessages = new List<string>();
        var fixes = new HashSet<string>(StringComparer.Ordinal);
        var staleTimes = new List<DateTimeOffset>();
        var truncated = false;
        var azAvailable = Cli.IsAvailable("az");

        if (refreshAuth)
        {
            tokenCache.Clear();
            identityCache.Clear();
        }

        if (settings.Organizations.Count == 0)
        {
            if (!azAvailable)
                return new ProviderResult(prs, accounts, new ProviderState(true, "Azure CLI (az) is not installed.", "winget install Microsoft.AzureCLI", null, "not_installed"));
            try
            {
                var probe = await Cli.RunAsync("az", "account", "get-access-token", "--resource", "499b84ac-1321-427f-aa17-267ca6975798", "--query", "expiresOn", "--output", "tsv");
                return new ProviderResult(prs, accounts, string.IsNullOrWhiteSpace(probe)
                    ? new ProviderState(true, "Azure CLI is not signed in.", "az login --allow-no-subscriptions", null, "signed_out")
                    : new ProviderState(true, "No Azure DevOps organizations added yet.", null, null, "no_orgs"));
            }
            catch (Exception ex) when (ex is InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception or ArgumentException)
            {
                return new ProviderResult(prs, accounts, new ProviderState(true, "Azure CLI is not signed in.", "az login --allow-no-subscriptions", null, "signed_out"));
            }
        }

        if (!azAvailable)
            return new ProviderResult(prs, accounts, new ProviderState(false, "Azure CLI (az) is not installed.", "winget install Microsoft.AzureCLI", null, "not_installed"));

        var orgTasks = settings.Organizations.Select(async org =>
        {
            var id = $"ado:{org.Name}";
            var scope = org.Tenant is null ? $"dev.azure.com/{org.Name}" : $"dev.azure.com/{org.Name} · tenant {org.Tenant}";
            var watchedGroups = org.ReviewerGroups.ToList();
            if (!org.Enabled)
            {
                return new OrgOutcome(
                    new List<PullRequest>(),
                    new Account(id, "ado", org.Name, true, false, scope, null, watchedGroups),
                    null, null, null, null, false);
            }
            var stage = "token";
            try
            {
                var tokenSw = Stopwatch.StartNew();
                var (token, fromCache) = await GetTokenAsync(org, force: refreshAuth);
                tokenSw.Stop();
                stage = "pull_requests";
                List<PullRequest> result;
                List<(string Message, bool Transient)> policyErrors;
                bool orgTruncated;
                try
                {
                    (result, policyErrors, orgTruncated) = await FetchAsync(org, token, tokenSw.ElapsedMilliseconds, fromCache, settings.HiddenRules);
                }
                catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
                {
                    tokenCache.TryRemove(TokenCacheKey(org), out _);
                    identityCache.TryRemove(org.Name, out _);
                    stage = "token";
                    tokenSw.Restart();
                    (token, _) = await GetTokenAsync(org, force: true);
                    tokenSw.Stop();
                    stage = "pull_requests";
                    (result, policyErrors, orgTruncated) = await FetchAsync(org, token, tokenSw.ElapsedMilliseconds, tokenFromCache: false, settings.HiddenRules);
                }

                var now = DateTimeOffset.UtcNow;
                cache[id] = (result, now);

                if (policyErrors.Count == 0)
                {
                    consecutiveFailures[id] = 0;
                    return new OrgOutcome(result, new Account(id, "ado", org.Name, true, true, scope, null, watchedGroups),
                        null, null, null, null, orgTruncated);
                }
                else
                {
                    var allTransient = policyErrors.All(e => e.Transient);
                    var failures = RecordFailure(consecutiveFailures, id, allTransient);
                    var policyOnlyCount = policyErrors.Count(e => !e.Message.StartsWith("Review page:", StringComparison.Ordinal));
                    var message = policyOnlyCount == policyErrors.Count
                        ? $"{org.Name}: Policy data is unavailable for {policyErrors.Count} pull request(s). {policyErrors[0].Message}"
                        : $"{org.Name}: Some pull request data could not be refreshed. {policyErrors[0].Message}";
                    if (ShouldSuppressBanner(allTransient, hasCache: true, failures))
                    {
                        return new OrgOutcome(result, new Account(id, "ado", org.Name, true, true, scope, null, watchedGroups),
                            null, message, null, now, orgTruncated);
                    }
                    else
                    {
                        return new OrgOutcome(result, new Account(id, "ado", org.Name, false, true, "Some pull request data is unavailable.", null, watchedGroups),
                            message, null, null, null, orgTruncated);
                    }
                }
            }
            catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception or JsonException or ArgumentException)
            {
                if (ex is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized })
                {
                    tokenCache.TryRemove(TokenCacheKey(org), out _);
                    identityCache.TryRemove(org.Name, out _);
                }

                var transient = Api.IsTransient(ex);
                var hasCache = cache.TryGetValue(id, out var saved);
                var failures = RecordFailure(consecutiveFailures, id, transient);
                var suppressed = ShouldSuppressBanner(transient, hasCache, failures);

                AppLog.Write("ado.load.error", new
                {
                    organization = org.Name,
                    stage,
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
                    return new OrgOutcome(savedPrs, new Account(id, "ado", org.Name, true, true, scope, null, watchedGroups),
                        null, $"{org.Name}: {ex.Message}", null, savedTime, false);
                }

                var fix = SignInFix(ex, org);
                return new OrgOutcome(savedPrs, new Account(id, "ado", org.Name, false, true, ex.Message, fix, watchedGroups),
                    $"{org.Name}: {ex.Message}", null, fix, savedTime, false);
            }
        }).ToArray();

        var outcomes = await Task.WhenAll(orgTasks);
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

        if (errors.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(false, string.Join(" ", errors),
                fixes.Count > 0 ? string.Join(" && ", fixes) : null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "error", truncated));

        if (staleMessages.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(true, string.Join(" ", staleMessages), null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "stale", truncated));

        return new ProviderResult(prs, accounts, new ProviderState(true, Status: "ready", Truncated: truncated));
    }

    public async Task<PrDetails> LoadDetailsAsync(AdoOrganization org, string projectId, int prNumber)
    {
        if (!Guid.TryParse(projectId, out _))
            throw new InvalidOperationException("Azure DevOps project ID is missing.");
        var baseUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}";
        var artifact = Uri.EscapeDataString($"vstfs:///CodeReview/CodeReviewId/{projectId}/{prNumber}");
        var url = $"{baseUrl}/{Uri.EscapeDataString(projectId)}/_apis/policy/evaluations?artifactId={artifact}&api-version=7.1-preview.1";

        var (token, fromCache) = await GetTokenAsync(org, force: false);
        JsonDocument evaluations;
        try
        {
            evaluations = await Api.GetAsync(url, token);
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
        {
            tokenCache.TryRemove(TokenCacheKey(org), out _);
            (token, _) = await GetTokenAsync(org, force: true);
            evaluations = await Api.GetAsync(url, token);
        }
        using (evaluations)
        {
            var (policies, checks) = ParsePoliciesAndChecks(evaluations.RootElement);
            return new PrDetails(checks, policies);
        }
    }

    private async Task<(string Token, bool FromCache)> GetTokenAsync(AdoOrganization org, bool force)
    {
        var key = TokenCacheKey(org);
        var now = DateTimeOffset.UtcNow;
        if (!force && tokenCache.TryGetValue(key, out var cached) && cached.ExpiresAt - now > TokenRefreshBuffer)
            return (cached.Token, true);

        var args = new List<string> { "account", "get-access-token", "--resource", "499b84ac-1321-427f-aa17-267ca6975798", "--output", "json" };
        if (!string.IsNullOrWhiteSpace(org.Tenant)) { args.Add("--tenant"); args.Add(org.Tenant); }
        var output = await Cli.RunAsync("az", args.ToArray());
        var parsed = ParseTokenResponse(output, now);
        tokenCache[key] = parsed;
        return (parsed.Token, false);
    }

    private static string TokenCacheKey(AdoOrganization org) => (org.Tenant ?? "").Trim();

    internal static (string Token, DateTimeOffset ExpiresAt) ParseTokenResponse(string json, DateTimeOffset now)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var token = root.Text("accessToken");
        if (string.IsNullOrWhiteSpace(token))
            throw new InvalidOperationException("Azure CLI returned an empty access token.");

        if (root.TryGetProperty("expires_on", out var epochEl) && epochEl.ValueKind == JsonValueKind.Number && epochEl.TryGetInt64(out var epoch))
            return (token, DateTimeOffset.FromUnixTimeSeconds(epoch));

        var expiresOn = root.Text("expiresOn");
        if (DateTimeOffset.TryParse(expiresOn, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var parsed))
            return (token, parsed.ToUniversalTime());

        return (token, now.AddMinutes(55));
    }

    internal static int RecordFailure(IDictionary<string, int> counts, string id, bool transient)
    {
        var current = counts.TryGetValue(id, out var existing) ? existing : 0;
        var next = transient ? current + 1 : TransientBannerThreshold;
        counts[id] = next;
        return next;
    }

    internal static bool ShouldSuppressBanner(bool transient, bool hasCache, int consecutiveFailureCount) =>
        transient && hasCache && consecutiveFailureCount < TransientBannerThreshold;

    internal static string? SignInFix(Exception error, AdoOrganization org)
    {
        var requiresSignIn = error is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized }
            || error is InvalidOperationException && error.Message.Contains("az login", StringComparison.OrdinalIgnoreCase);
        if (!requiresSignIn) return null;
        return string.IsNullOrWhiteSpace(org.Tenant)
            ? "az login --allow-no-subscriptions"
            : $"az login --allow-no-subscriptions --tenant {org.Tenant}";
    }

    private async Task<(List<PullRequest> PullRequests, List<(string Message, bool Transient)> Errors, bool Truncated)> FetchAsync(
        AdoOrganization org, string token, long tokenMs, bool tokenFromCache, IReadOnlyList<HiddenRule>? hiddenRules = null)
    {
        var rules = hiddenRules ?? [];
        var baseUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}";
        var idSw = Stopwatch.StartNew();
        var identityFromCache = identityCache.TryGetValue(org.Name, out var identity);
        if (!identityFromCache || string.IsNullOrEmpty(identity))
        {
            using var connection = await Api.GetAsync($"{baseUrl}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1", token);
            var root = connection.RootElement;
            identity = root.TryGetProperty("authorizedUser", out var user) && user.ValueKind == JsonValueKind.Object
                ? user.Text("id") : "";
            if (identity.Length == 0) identity = root.GetProperty("authenticatedUser").Text("id");
            if (!Guid.TryParse(identity, out _)) throw new InvalidOperationException("Azure DevOps did not return the signed-in user ID.");
            identityCache[org.Name] = identity;
            identityFromCache = false;
        }
        idSw.Stop();

        var fetchSw = Stopwatch.StartNew();
        var pageWarnings = new ConcurrentBag<(string Message, bool Transient)>();
        bool IsSelfAuthored(JsonElement item) =>
            item.TryGetProperty("createdBy", out var createdBy) && createdBy.ValueKind == JsonValueKind.Object
            && createdBy.Text("id").Equals(identity, StringComparison.OrdinalIgnoreCase);

        bool IsHiddenReview(JsonElement item) => IsRawPullRequestHidden(item, org, "reviewer", rules);

        var authoredTask = FetchPullRequestPagesAsync(baseUrl, token, "searchCriteria.creatorId", identity, maxItems: null);
        var directReviewTask = FetchReviewPagesAsync(baseUrl, token, "searchCriteria.reviewerId", identity, ReviewCap, ReviewScanLimit,
            IsSelfAuthored, IsHiddenReview, pageWarnings);
        using var groupLimit = new SemaphoreSlim(MaxConcurrentGroupQueries);
        var groupTasks = org.ReviewerGroups
            .Where(g => Guid.TryParse(g.Id, out _))
            .Select(async group =>
            {
                await groupLimit.WaitAsync();
                try
                {
                    var (items, groupTruncated) = await FetchReviewPagesAsync(baseUrl, token, "searchCriteria.reviewerId", group.Id,
                        ReviewCap, ReviewScanLimit, IsSelfAuthored, IsHiddenReview, pageWarnings);
                    return (Group: group, Items: items, Truncated: groupTruncated);
                }
                catch (HttpRequestException ex) when (ex.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.NotFound)
                {
                    AppLog.Write("ado.group.query.skipped", new { organization = org.Name, groupId = group.Id, status = (int?)ex.StatusCode });
                    return (Group: group, Items: new List<JsonElement>(), Truncated: false);
                }
                finally { groupLimit.Release(); }
            }).ToArray();

        await Task.WhenAll(authoredTask, directReviewTask, Task.WhenAll(groupTasks));
        fetchSw.Stop();

        var (pullRequests, _) = authoredTask.Result;
        var (directReviews, directTruncated) = directReviewTask.Result;
        var groupResults = groupTasks.Select(t => t.Result).ToList();
        var truncated = directTruncated || groupResults.Any(r => r.Truncated);

        suggestedGroupsCache[org.Name] = ExtractContainerGroups(pullRequests.Concat(directReviews));

        var policySw = Stopwatch.StartNew();
        using var limit = new SemaphoreSlim(6);
        var authoredResults = await Task.WhenAll(pullRequests.Select(async item =>
        {
            var project = item.GetProperty("repository").GetProperty("project");
            var projectId = project.Text("id");
            var projectName = project.Text("name");
            if (!Guid.TryParse(projectId, out _) || string.IsNullOrEmpty(projectName))
                throw new InvalidOperationException("Azure DevOps returned a pull request without project details.");
            if (IsRawPullRequestHidden(item, org, "author", rules))
                return (PullRequest: ParsePullRequest(item, null, org, projectName, detailsLoaded: false, projectId: projectId), Error: ((string Message, bool Transient)?)null);

            await limit.WaitAsync();
            try
            {
                var artifact = Uri.EscapeDataString($"vstfs:///CodeReview/CodeReviewId/{projectId}/{item.Number("pullRequestId")}");
                using var evaluations = await Api.GetAsync($"{baseUrl}/{Uri.EscapeDataString(projectId)}/_apis/policy/evaluations?artifactId={artifact}&api-version=7.1-preview.1", token);
                return (PullRequest: ParsePullRequest(item, evaluations.RootElement, org, projectName, projectId: projectId), Error: ((string Message, bool Transient)?)null);
            }
            catch (Exception ex) when (ex is HttpRequestException or TimeoutException or JsonException)
            {
                AppLog.Write("ado.policy.error", new { organization = org.Name, pullRequest = item.Number("pullRequestId"),
                    errorType = ex.GetType().Name, error = ex.Message });
                return (PullRequest: ParsePullRequest(item, null, org, projectName, projectId: projectId), Error: ((string Message, bool Transient)?)(ex.Message, Api.IsTransient(ex)));
            }
            finally { limit.Release(); }
        }));
        policySw.Stop();

        var authoredIds = new HashSet<int>(pullRequests.Select(p => p.Number("pullRequestId")));
        var reviewMap = new Dictionary<int, (JsonElement Item, bool Direct, List<AdoReviewerGroup> MatchedGroups)>();

        void MergeReview(JsonElement item, bool direct, AdoReviewerGroup? matchedGroup)
        {
            var prId = item.Number("pullRequestId");
            if (prId <= 0 || authoredIds.Contains(prId)) return;
            if (IsSelfAuthored(item)) return;

            if (!reviewMap.TryGetValue(prId, out var entry))
                entry = (item, direct, []);
            else
                entry = (entry.Item, entry.Direct || direct, entry.MatchedGroups);

            if (matchedGroup is not null && !entry.MatchedGroups.Any(g => g.Id.Equals(matchedGroup.Id, StringComparison.OrdinalIgnoreCase)))
                entry.MatchedGroups.Add(matchedGroup);
            reviewMap[prId] = entry;
        }

        foreach (var item in directReviews) MergeReview(item, direct: true, matchedGroup: null);
        foreach (var (group, items, _) in groupResults)
            foreach (var item in items) MergeReview(item, direct: false, matchedGroup: group);

        var allPrs = authoredResults.Select(r => r.PullRequest).ToList();
        foreach (var (_, (item, direct, matchedGroups)) in reviewMap)
        {
            var project = item.GetProperty("repository").GetProperty("project");
            var projectId = project.Text("id");
            var projectName = project.Text("name");
            if (string.IsNullOrEmpty(projectName)) continue;
            var myVote = FindReviewerVote(item, identity);
            var groupApproved = matchedGroups.Any(g => IsReviewerApproved(item, g.Id));
            var requestedGroups = matchedGroups.Count > 0 ? matchedGroups.Select(g => g.Name).ToList() : null;
            allPrs.Add(ParsePullRequest(item, null, org, projectName, role: "reviewer",
                reviewAssignment: direct ? "direct" : "group", requestedGroups: requestedGroups,
                myVote: myVote, groupApproved: groupApproved, detailsLoaded: false, projectId: projectId));
        }

        allPrs = await avatars.LoadAsync(allPrs, token, $"ado:{org.Name}:{identity}", "dev.azure.com",
            skip: pr => HiddenRuleMatcher.IsHidden(pr, rules));
        var hiddenCount = allPrs.Count(pr => HiddenRuleMatcher.IsHidden(pr, rules));
        AppLog.Write("ado.load.timing", new
        {
            organization = org.Name,
            tokenMs,
            tokenFromCache,
            identityMs = idSw.ElapsedMilliseconds,
            identityFromCache,
            fetchMs = fetchSw.ElapsedMilliseconds,
            policyMs = policySw.ElapsedMilliseconds,
            authoredCount = authoredResults.Length,
            reviewCount = reviewMap.Count,
            hiddenCount,
            groupCount = groupResults.Count,
            truncated
        });

        var allErrors = authoredResults.Where(r => r.Error is not null).Select(r => r.Error!.Value).ToList();
        allErrors.AddRange(pageWarnings);
        return (allPrs, allErrors, truncated);
    }

    internal static bool IsRawPullRequestHidden(JsonElement pr, AdoOrganization org, string role, IReadOnlyList<HiddenRule> rules)
    {
        if (rules.Count == 0) return false;
        var repo = pr.TryGetProperty("repository", out var r) && r.ValueKind == JsonValueKind.Object ? r : default;
        var repoName = repo.ValueKind == JsonValueKind.Object ? repo.Text("name") : "";
        var projectName = repo.ValueKind == JsonValueKind.Object && repo.TryGetProperty("project", out var p) && p.ValueKind == JsonValueKind.Object
            ? p.Text("name") : "";
        var repoUrl = !string.IsNullOrEmpty(projectName) && !string.IsNullOrEmpty(repoName)
            ? $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}/{Uri.EscapeDataString(projectName)}/_git/{Uri.EscapeDataString(repoName)}"
            : "";
        var createdBy = pr.TryGetProperty("createdBy", out var c) && c.ValueKind == JsonValueKind.Object ? c : default;
        var author = createdBy.ValueKind == JsonValueKind.Object ? createdBy.Text("displayName") : "";
        var authorId = createdBy.ValueKind == JsonValueKind.Object ? createdBy.Text("id") : "";
        var authorUniqueName = createdBy.ValueKind == JsonValueKind.Object ? createdBy.Text("uniqueName") : "";
        return HiddenRuleMatcher.IsHidden("ado", org.Name, role, author, authorId, authorUniqueName, repoUrl, rules);
    }

    internal static async Task<(List<JsonElement> Items, bool Truncated)> CollectReviewPagesAsync(
        Func<int, int, Task<JsonElement[]>> fetchPage,
        int visibleCap,
        int rawScanLimit,
        Func<JsonElement, bool> isSelfAuthored,
        Func<JsonElement, bool> isHidden,
        Action<Exception>? onPartialPageError = null,
        int pageSize = ReviewPageSize)
    {
        var items = new List<JsonElement>();
        var seenIds = new HashSet<int>();
        var visibleCount = 0;
        var scanned = 0;
        var skip = 0;
        var truncated = false;

        while (scanned < rawScanLimit)
        {
            var remainingScan = rawScanLimit - scanned;
            var requestTop = Math.Min(pageSize + 1, remainingScan);
            JsonElement[] page;
            try
            {
                page = await fetchPage(skip, requestTop);
            }
            catch (Exception ex) when (skip > 0 && Api.IsTransient(ex))
            {
                onPartialPageError?.Invoke(ex);
                truncated = true;
                break;
            }

            if (page.Length == 0) break;

            var hitVisibleLimit = false;
            foreach (var raw in page)
            {
                scanned++;
                var prId = raw.Number("pullRequestId");
                if (prId > 0 && !seenIds.Add(prId)) continue;
                if (isSelfAuthored(raw)) continue;

                var hidden = isHidden(raw);
                if (!hidden)
                {
                    if (visibleCount >= visibleCap)
                    {
                        truncated = true;
                        hitVisibleLimit = true;
                        break;
                    }
                    visibleCount++;
                }
                items.Add(raw.Clone());
            }

            if (hitVisibleLimit) break;
            if (page.Length < Math.Min(pageSize, remainingScan)) break;

            skip += page.Length;
            if (scanned >= rawScanLimit)
            {
                truncated = true;
                break;
            }
        }

        return (items, truncated);
    }

    private static Task<(List<JsonElement> Items, bool Truncated)> FetchReviewPagesAsync(
        string baseUrl, string token, string filterKey, string identity, int visibleCap, int rawScanLimit,
        Func<JsonElement, bool> isSelfAuthored, Func<JsonElement, bool> isHidden,
        ConcurrentBag<(string Message, bool Transient)> pageWarnings) =>
        CollectReviewPagesAsync(
            async (skip, top) =>
            {
                var url = $"{baseUrl}/_apis/git/pullrequests?{filterKey}={Uri.EscapeDataString(identity)}&searchCriteria.status=active&%24top={top}&%24skip={skip}&api-version=7.1";
                using var page = await Api.GetAsync(url, token);
                return page.RootElement.Array("value").Select(item => item.Clone()).ToArray();
            },
            visibleCap, rawScanLimit, isSelfAuthored, isHidden,
            ex => pageWarnings.Add(($"Review page: {ex.Message}", true)));

    private static async Task<(List<JsonElement> Items, bool Truncated)> FetchPullRequestPagesAsync(
        string baseUrl, string token, string filterKey, string identity, int? maxItems)
    {
        if (maxItems is int cap)
        {
            var url = $"{baseUrl}/_apis/git/pullrequests?{filterKey}={Uri.EscapeDataString(identity)}&searchCriteria.status=active&%24top={cap + 1}&%24skip=0&api-version=7.1";
            using var page = await Api.GetAsync(url, token);
            var items = page.RootElement.Array("value").ToArray();
            var truncated = items.Length > cap;
            var take = truncated ? cap : items.Length;
            var list = new List<JsonElement>(take);
            for (var i = 0; i < take; i++) list.Add(items[i].Clone());
            return (list, truncated);
        }

        var pullRequests = new List<JsonElement>();
        var skip = 0;
        int count;
        do
        {
            var url = $"{baseUrl}/_apis/git/pullrequests?{filterKey}={Uri.EscapeDataString(identity)}&searchCriteria.status=active&%24top=100&%24skip={skip}&api-version=7.1";
            using var page = await Api.GetAsync(url, token);
            var items = page.RootElement.Array("value").ToArray();
            count = items.Length;
            pullRequests.AddRange(items.Select(item => item.Clone()));
            skip += count;
        } while (count == 100);
        return (pullRequests, false);
    }

    public async Task<List<AdoReviewerGroupSuggestion>> SuggestReviewerGroupsAsync(AdoOrganization org)
    {
        var byId = new Dictionary<string, (AdoReviewerGroupSuggestion Item, int Rank)>(StringComparer.OrdinalIgnoreCase);
        if (suggestedGroupsCache.TryGetValue(org.Name, out var fromPrs))
        {
            var rank = 0;
            foreach (var group in fromPrs)
                byId[group.Id] = (group, rank++);
        }

        var (token, fromCache) = await GetTokenAsync(org, force: false);
        var teamsUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}/_apis/teams?%24mine=true&%24top=100&api-version=7.1-preview.3";
        try
        {
            JsonDocument doc;
            try { doc = await Api.GetAsync(teamsUrl, token); }
            catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
            {
                tokenCache.TryRemove(TokenCacheKey(org), out _);
                (token, _) = await GetTokenAsync(org, force: true);
                doc = await Api.GetAsync(teamsUrl, token);
            }
            using (doc)
            {
                var teamRank = 1000;
                foreach (var team in ParseTeams(doc.RootElement))
                {
                    if (!byId.ContainsKey(team.Id))
                        byId[team.Id] = (team, teamRank++);
                }
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or TimeoutException or JsonException)
        {
            AppLog.Write("ado.teams.suggest.error", new { organization = org.Name, errorType = ex.GetType().Name, error = ex.Message });
        }

        return byId.Values.OrderBy(v => v.Rank).ThenBy(v => v.Item.Name, StringComparer.OrdinalIgnoreCase).Select(v => v.Item).ToList();
    }

    public async Task<List<AdoReviewerGroupSuggestion>> SearchReviewerGroupsAsync(AdoOrganization org, string query)
    {
        query = query.Trim();
        if (query.Length < 2) return [];

        var (token, fromCache) = await GetTokenAsync(org, force: false);
        // Use the org host with IMS scope so materialized Entra/AAD groups return their org localId
        // (vssps returns empty localId for AAD groups, and "source" fills MaxResults with unmaterialized groups).
        var url = IdentityPickerUrl(org.Name);
        var body = BuildIdentityPickerRequest(query);

        JsonDocument doc;
        try { doc = await Api.PostAsync(url, token, body, "application/json;api-version=5.1-preview.1"); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
        {
            tokenCache.TryRemove(TokenCacheKey(org), out _);
            (token, _) = await GetTokenAsync(org, force: true);
            doc = await Api.PostAsync(url, token, body, "application/json;api-version=5.1-preview.1");
        }
        using (doc) return ParseIdentityPickerGroups(doc.RootElement);
    }

    internal static string IdentityPickerUrl(string organization) =>
        $"https://dev.azure.com/{Uri.EscapeDataString(organization)}/_apis/IdentityPicker/Identities";

    internal static object BuildIdentityPickerRequest(string query) => new
    {
        identityTypes = new[] { "group" },
        operationScopes = new[] { "ims" },
        options = new { MinResults = 10, MaxResults = 25 },
        properties = new[] { "DisplayName", "SamAccountName", "SignInAddress", "Mail", "MailNickname", "Description", "LocalId" },
        query
    };

    internal static List<AdoReviewerGroupSuggestion> ExtractContainerGroups(IEnumerable<JsonElement> prs)
    {
        var counts = new Dictionary<string, (AdoReviewerGroupSuggestion Group, int Count)>(StringComparer.OrdinalIgnoreCase);

        void Record(JsonElement reviewer)
        {
            if (reviewer.ValueKind != JsonValueKind.Object || !reviewer.Flag("isContainer")) return;
            var id = reviewer.Text("id");
            var name = reviewer.Text("displayName");
            if (!Guid.TryParse(id, out var guid) || guid == Guid.Empty || string.IsNullOrWhiteSpace(name)) return;
            var uniqueName = reviewer.Text("uniqueName");
            var email = uniqueName.Contains('@') ? uniqueName : null;
            if (counts.TryGetValue(id, out var existing))
                counts[id] = (existing.Group, existing.Count + 1);
            else
                counts[id] = (new AdoReviewerGroupSuggestion(id, name, email, "pr"), 1);
        }

        foreach (var pr in prs)
        {
            foreach (var reviewer in pr.Array("reviewers"))
            {
                Record(reviewer);
                foreach (var voted in reviewer.Array("votedFor"))
                    Record(voted);
            }
        }

        return counts.Values
            .OrderByDescending(v => v.Count)
            .ThenBy(v => v.Group.Name, StringComparer.OrdinalIgnoreCase)
            .Select(v => v.Group)
            .ToList();
    }

    internal static List<AdoReviewerGroupSuggestion> ParseTeams(JsonElement root)
    {
        var teams = new List<AdoReviewerGroupSuggestion>();
        foreach (var item in root.Array("value"))
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            var id = item.Text("id");
            var name = item.Text("name");
            if (!Guid.TryParse(id, out var guid) || guid == Guid.Empty || string.IsNullOrWhiteSpace(name)) continue;
            var projectName = item.Text("projectName");
            var subtitle = string.IsNullOrWhiteSpace(projectName) ? null : projectName;
            teams.Add(new AdoReviewerGroupSuggestion(id, name, subtitle, "team"));
        }
        return teams;
    }

    internal static List<AdoReviewerGroupSuggestion> ParseIdentityPickerGroups(JsonElement root)
    {
        var results = new Dictionary<string, AdoReviewerGroupSuggestion>(StringComparer.OrdinalIgnoreCase);
        foreach (var bucket in root.Array("results"))
        {
            if (bucket.ValueKind != JsonValueKind.Object) continue;
            foreach (var identity in bucket.Array("identities"))
            {
                if (identity.ValueKind != JsonValueKind.Object) continue;
                var id = identity.Text("localId");
                var name = identity.Text("displayName");
                if (!Guid.TryParse(id, out var guid) || guid == Guid.Empty || string.IsNullOrWhiteSpace(name)) continue;
                var email = identity.Text("mail");
                if (string.IsNullOrWhiteSpace(email)) email = identity.Text("signInAddress");
                if (string.IsNullOrWhiteSpace(email)) email = identity.Text("scopeName");
                if (string.IsNullOrWhiteSpace(email)) email = identity.Text("description");
                results.TryAdd(id, new AdoReviewerGroupSuggestion(id, name, string.IsNullOrWhiteSpace(email) ? null : email, "search"));
            }
        }
        return results.Values.OrderBy(g => g.Name, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private static string? FindReviewerVote(JsonElement pr, string identityId)
    {
        foreach (var r in pr.Array("reviewers"))
        {
            if (r.ValueKind == JsonValueKind.Object && r.Text("id").Equals(identityId, StringComparison.OrdinalIgnoreCase))
                return MapVote(r.Number("vote"));
        }
        return null;
    }

    private static bool IsReviewerApproved(JsonElement pr, string reviewerId) =>
        pr.Array("reviewers").Any(r => r.ValueKind == JsonValueKind.Object
            && r.Text("id").Equals(reviewerId, StringComparison.OrdinalIgnoreCase)
            && r.Number("vote") >= 10);

    private static string? MapVote(int vote) => vote switch
    {
        >= 10 => "approved",
        5 => "suggestions",
        -5 => "waiting",
        <= -10 => "changes",
        _ => null
    };

    internal static (List<Policy>? Policies, Checks Checks) ParsePoliciesAndChecks(JsonElement? evaluations)
    {
        var policies = evaluations?.Array("value").Select(p =>
        {
            var configuration = p.GetProperty("configuration");
            var type = configuration.GetProperty("type");
            var name = type.Text("displayName", "Policy");
            var state = p.Text("status") switch
            {
                "approved" => "success",
                "rejected" or "broken" => "failure",
                "running" or "queued" => "pending",
                _ => "unknown"
            };
            return new Policy(name, state, p.Text("status"));
        }).ToList();
        var checks = (policies ?? []).Where(p => p.Name.Contains("build", StringComparison.OrdinalIgnoreCase))
            .Select(p => new CheckItem(p.Name, p.State)).ToList();
        return (policies, GitHubProvider.Summarize(checks));
    }

    internal static PullRequest ParsePullRequest(
        JsonElement pr, JsonElement? evaluations, AdoOrganization org, string projectName,
        string role = "author", string? reviewAssignment = null, List<string>? requestedGroups = null,
        string? myVote = null, bool groupApproved = false, bool detailsLoaded = true, string? projectId = null)
    {
        var repo = pr.GetProperty("repository");
        var repoName = repo.Text("name");
        var number = pr.Number("pullRequestId");
        var repoUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}/{Uri.EscapeDataString(projectName)}/_git/{Uri.EscapeDataString(repoName)}";
        var reviewers = pr.Array("reviewers").Select(r => new Reviewer(
            r.Text("displayName"),
            MapVote(r.Number("vote")),
            r.Flag("isRequired"))).ToList();
        var review = reviewers.Any(r => r.Vote == "changes") ? "changes"
            : reviewers.Any(r => r.Vote == "approved") ? "approved" : "pending";
        var (policies, checks) = ParsePoliciesAndChecks(evaluations);
        var source = pr.Text("sourceRefName").Replace("refs/heads/", "", StringComparison.Ordinal);
        var target = pr.Text("targetRefName").Replace("refs/heads/", "", StringComparison.Ordinal);
        var createdBy = pr.GetProperty("createdBy");
        var authorId = createdBy.Text("id");
        var authorUniqueName = createdBy.Text("uniqueName");
        return new PullRequest("ado", org.Name, $"ado/{org.Name}/{projectName}/{number}", $"{repoUrl}/pullrequest/{number}", repoUrl, null,
            projectName, repoName, number, role, createdBy.Text("displayName"), pr.Text("title"),
            source, target, DateTimeOffset.Parse(pr.Text("creationDate")), "Created", review, pr.Flag("isDraft"),
            pr.Text("mergeStatus") == "conflicts",
            pr.Text("mergeStatus") == "succeeded" && policies is { Count: > 0 } && policies.All(p => p.State == "success"),
            0, checks, reviewers, policies, reviewAssignment, requestedGroups, myVote, groupApproved,
            DetailsLoaded: detailsLoaded, ProjectId: projectId, AuthorAvatarUrl: createdBy.Text("imageUrl"),
            AuthorId: string.IsNullOrWhiteSpace(authorId) ? null : authorId,
            AuthorUniqueName: string.IsNullOrWhiteSpace(authorUniqueName) ? null : authorUniqueName);
    }
}
