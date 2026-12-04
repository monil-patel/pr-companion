using System.Net;
using System.Text.Json;

namespace PrCompanion;

internal sealed class GitHubProvider
{
    private readonly Dictionary<string, (List<PullRequest> PullRequests, DateTimeOffset Time)> cache = new();
    private readonly Dictionary<string, int> consecutiveFailures = new(StringComparer.OrdinalIgnoreCase);

    private const string Query = """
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

    public async Task<ProviderResult> LoadAsync(AppSettings settings, bool force = false)
    {
        var prs = new List<PullRequest>();
        var accounts = new List<Account>();
        var errors = new List<string>();
        var staleMessages = new List<string>();
        var fixes = new HashSet<string>(StringComparer.Ordinal);
        var staleTimes = new List<DateTimeOffset>();
        if (!Cli.IsAvailable("gh"))
            return new ProviderResult(prs, accounts, new ProviderState(false, "GitHub CLI (gh) is not installed.", "winget install GitHub.cli", null, "not_installed"));

        var signedOut = false;
        try
        {
            using var status = JsonDocument.Parse(await Cli.RunAsync("gh", "auth", "status", "--json", "hosts"));
            consecutiveFailures["github:status"] = 0;
            foreach (var host in status.RootElement.GetProperty("hosts").EnumerateObject())
            {
                foreach (var entry in SelectAccounts(host.Value))
                {
                    var login = entry.Text("login");
                    var id = $"github:{host.Name}:{login}";
                    var enabled = !settings.DisabledAccounts.Contains(id, StringComparer.OrdinalIgnoreCase);
                    var label = $"{login} · {host.Name}";
                    if (!enabled)
                    {
                        accounts.Add(new Account(id, "github", label, true, false, "Disabled"));
                        continue;
                    }
                    try
                    {
                        var token = await Cli.RunAsync("gh", TokenArguments(host.Name, login, entry.Flag("active")));
                        var (result, warnings) = await FetchAsync(host.Name, login, label, token);
                        cache[id] = (result, DateTimeOffset.UtcNow);
                        consecutiveFailures[id] = 0;
                        prs.AddRange(result);
                        if (warnings.Count > 0) errors.Add($"{label}: {string.Join("; ", warnings.Distinct())}");
                        accounts.Add(new Account(id, "github", label, warnings.Count == 0, true,
                            warnings.Count == 0 ? "All repositories" : "Some GitHub data is unavailable."));
                    }
                    catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception or JsonException)
                    {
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

                        if (hasCache)
                        {
                            prs.AddRange(saved.PullRequests);
                            staleTimes.Add(saved.Time);
                        }

                        if (suppressed)
                        {
                            staleMessages.Add($"{label}: {ex.Message}");
                            accounts.Add(new Account(id, "github", label, true, true, "All repositories"));
                        }
                        else
                        {
                            errors.Add($"{label}: {ex.Message}");
                            var fix = SignInFix(ex);
                            if (fix is not null) fixes.Add(fix);
                            accounts.Add(new Account(id, "github", label, false, true, ex.Message, fix));
                        }
                    }
                }
            }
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
                staleTimes.Count > 0 ? staleTimes.Min() : null, "signed_out"));
        if (errors.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(false, string.Join(" ", errors),
                fixes.Count > 0 ? string.Join(" && ", fixes) : null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "error"));
        if (staleMessages.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(true, string.Join(" ", staleMessages), null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "stale"));
        return new ProviderResult(prs, accounts, new ProviderState(true, Status: "ready"));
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

    internal static string[] TokenArguments(string host, string login, bool active) => active
        ? ["auth", "token", "--hostname", host]
        : ["auth", "token", "--hostname", host, "--user", login];

    private static async Task<(List<PullRequest> PullRequests, List<string> Warnings)> FetchAsync(string host, string login, string label, string token)
    {
        var apiHost = host.Equals("github.com", StringComparison.OrdinalIgnoreCase) ? "api.github.com"
            : host.EndsWith(".ghe.com", StringComparison.OrdinalIgnoreCase) ? $"api.{host}" : host;
        var endpoint = $"https://{apiHost}/{(apiHost == host ? "api/" : "")}graphql";
        var prs = new List<PullRequest>();
        var warnings = new List<string>();
        string? cursor = null;
        bool more;
        do
        {
            var (document, pageWarnings) = await Api.GraphQlAsync(endpoint, token, Query, new { search = $"is:pr is:open author:{login}", after = cursor });
            using var doc = document;
            warnings.AddRange(pageWarnings);
            var search = doc.RootElement.GetProperty("data").GetProperty("search");
            if (search.ValueKind != JsonValueKind.Object)
                throw new InvalidOperationException("GitHub did not return pull request search results.");
            if (search.Number("issueCount") > 1000)
                throw new InvalidOperationException("GitHub search exceeds its 1,000-result limit.");
            foreach (var node in search.Array("nodes"))
            {
                if (node.ValueKind != JsonValueKind.Object || !node.TryGetProperty("repository", out var repo)
                    || repo.ValueKind != JsonValueKind.Object || !DateTimeOffset.TryParse(node.Text("updatedAt"), out _))
                {
                    warnings.Add("A pull request could not be loaded.");
                    continue;
                }
                prs.Add(ParsePullRequest(node, host, label));
            }
            if (!search.TryGetProperty("pageInfo", out var page) || page.ValueKind != JsonValueKind.Object
                || !page.TryGetProperty("hasNextPage", out var hasNextPage)
                || hasNextPage.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                throw new InvalidOperationException("GitHub did not return valid pagination information.");
            more = page.Flag("hasNextPage");
            cursor = page.Text("endCursor");
            if (more && string.IsNullOrEmpty(cursor)) throw new InvalidOperationException("GitHub did not return a continuation cursor.");
        } while (more);
        return (prs, warnings);
    }

    internal static PullRequest ParsePullRequest(JsonElement pr, string host, string account)
    {
        var repo = pr.GetProperty("repository");
        var number = pr.Number("number");
        var fullName = repo.Text("nameWithOwner");
        var url = pr.Text("url");
        var votes = new Dictionary<string, Reviewer>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in pr.GetProperty("latestReviews").Array("nodes"))
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("author", out var author) || author.ValueKind != JsonValueKind.Object) continue;
            var name = author.Text("login");
            var vote = item.Text("state") switch { "APPROVED" => "approved", "CHANGES_REQUESTED" => "changes", "COMMENTED" => "commented", _ => null };
            if (name.Length > 0) votes[name] = new Reviewer(name, vote);
        }
        foreach (var item in pr.GetProperty("reviewRequests").Array("nodes"))
        {
            if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("requestedReviewer", out var reviewer) || reviewer.ValueKind != JsonValueKind.Object) continue;
            var name = reviewer.Text("login", reviewer.Text("name"));
            if (name.Length > 0) votes[name] = new Reviewer(name, null);
        }
        var checks = new List<CheckItem>();
        var commits = pr.GetProperty("commits").Array("nodes").ToArray();
        if (commits.Length > 0 && commits[0].ValueKind == JsonValueKind.Object
            && commits[0].TryGetProperty("commit", out var commit) && commit.ValueKind == JsonValueKind.Object
            && commit.TryGetProperty("statusCheckRollup", out var rollup) && rollup.ValueKind == JsonValueKind.Object
            && rollup.TryGetProperty("contexts", out var contexts) && contexts.ValueKind == JsonValueKind.Object)
        {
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
        }
        var review = pr.Text("reviewDecision") switch { "APPROVED" => "approved", "CHANGES_REQUESTED" => "changes", "REVIEW_REQUIRED" => "pending", _ => "unknown" };
        return new PullRequest("github", account, $"gh/{host}/{fullName}/{number}", url, repo.Text("url"), $"{url}/checks",
            repo.GetProperty("owner").Text("login"), repo.Text("name"), number, "author", pr.GetProperty("author").Text("login"),
            pr.Text("title"), pr.Text("headRefName"), pr.Text("baseRefName"), DateTimeOffset.Parse(pr.Text("updatedAt")),
            "Updated", review, pr.Flag("isDraft"), pr.Text("mergeable") == "CONFLICTING", pr.Text("mergeStateStatus") == "CLEAN",
            0, Summarize(checks), votes.Values.ToList());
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
