using System.Globalization;
using System.Net;
using System.Text.Json;

namespace PrCompanion;

internal sealed class AzureDevOpsProvider
{
    internal const int TransientBannerThreshold = 3;
    internal static readonly TimeSpan TokenRefreshBuffer = TimeSpan.FromMinutes(5);

    private readonly Dictionary<string, (List<PullRequest> PullRequests, DateTimeOffset Time)> cache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, (string Token, DateTimeOffset ExpiresAt)> tokenCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, int> consecutiveFailures = new(StringComparer.OrdinalIgnoreCase);

    public async Task<ProviderResult> LoadAsync(AppSettings settings, bool force = false)
    {
        var prs = new List<PullRequest>();
        var accounts = new List<Account>();
        var errors = new List<string>();
        var staleMessages = new List<string>();
        var fixes = new HashSet<string>(StringComparer.Ordinal);
        var staleTimes = new List<DateTimeOffset>();
        var azAvailable = Cli.IsAvailable("az");

        if (force) tokenCache.Clear();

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

        foreach (var org in settings.Organizations)
        {
            var id = $"ado:{org.Name}";
            var scope = org.Tenant is null ? $"dev.azure.com/{org.Name}" : $"dev.azure.com/{org.Name} · tenant {org.Tenant}";
            if (!org.Enabled)
            {
                accounts.Add(new Account(id, "ado", org.Name, true, false, scope));
                continue;
            }
            var stage = "token";
            try
            {
                var (token, fromCache) = await GetTokenAsync(org, force);
                stage = "pull_requests";
                List<PullRequest> result;
                List<(string Message, bool Transient)> policyErrors;
                try
                {
                    (result, policyErrors) = await FetchAsync(org, token);
                }
                catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized && fromCache)
                {
                    tokenCache.Remove(TokenCacheKey(org));
                    stage = "token";
                    (token, _) = await GetTokenAsync(org, force: true);
                    stage = "pull_requests";
                    (result, policyErrors) = await FetchAsync(org, token);
                }

                var now = DateTimeOffset.UtcNow;
                cache[id] = (result, now);
                prs.AddRange(result);

                if (policyErrors.Count == 0)
                {
                    consecutiveFailures[id] = 0;
                    accounts.Add(new Account(id, "ado", org.Name, true, true, scope));
                }
                else
                {
                    var allTransient = policyErrors.All(e => e.Transient);
                    var failures = RecordFailure(consecutiveFailures, id, allTransient);
                    var message = $"{org.Name}: Policy data is unavailable for {policyErrors.Count} pull request(s). {policyErrors[0].Message}";
                    if (ShouldSuppressBanner(allTransient, hasCache: true, failures))
                    {
                        staleMessages.Add(message);
                        staleTimes.Add(now);
                        accounts.Add(new Account(id, "ado", org.Name, true, true, scope));
                    }
                    else
                    {
                        errors.Add(message);
                        accounts.Add(new Account(id, "ado", org.Name, false, true, "Some policy data is unavailable."));
                    }
                }
            }
            catch (Exception ex) when (ex is HttpRequestException or InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception or JsonException or ArgumentException)
            {
                if (ex is HttpRequestException { StatusCode: HttpStatusCode.Unauthorized })
                    tokenCache.Remove(TokenCacheKey(org));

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

                if (hasCache)
                {
                    prs.AddRange(saved.PullRequests);
                    staleTimes.Add(saved.Time);
                }

                if (suppressed)
                {
                    staleMessages.Add($"{org.Name}: {ex.Message}");
                    accounts.Add(new Account(id, "ado", org.Name, true, true, scope));
                }
                else
                {
                    errors.Add($"{org.Name}: {ex.Message}");
                    var fix = SignInFix(ex, org);
                    if (fix is not null) fixes.Add(fix);
                    accounts.Add(new Account(id, "ado", org.Name, false, true, ex.Message, fix));
                }
            }
        }

        if (errors.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(false, string.Join(" ", errors),
                fixes.Count > 0 ? string.Join(" && ", fixes) : null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "error"));

        if (staleMessages.Count > 0)
            return new ProviderResult(prs, accounts, new ProviderState(true, string.Join(" ", staleMessages), null,
                staleTimes.Count > 0 ? staleTimes.Min() : null, "stale"));

        return new ProviderResult(prs, accounts, new ProviderState(true, Status: "ready"));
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

    internal static int RecordFailure(Dictionary<string, int> counts, string id, bool transient)
    {
        var next = transient ? counts.GetValueOrDefault(id) + 1 : TransientBannerThreshold;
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

    private static async Task<(List<PullRequest> PullRequests, List<(string Message, bool Transient)> Errors)> FetchAsync(AdoOrganization org, string token)
    {
        var baseUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}";
        using var connection = await Api.GetAsync($"{baseUrl}/_apis/connectionData?connectOptions=none&lastChangeId=-1&lastChangeId64=-1", token);
        var root = connection.RootElement;
        var identity = root.TryGetProperty("authorizedUser", out var user) && user.ValueKind == JsonValueKind.Object
            ? user.Text("id") : "";
        if (identity.Length == 0) identity = root.GetProperty("authenticatedUser").Text("id");
        if (!Guid.TryParse(identity, out _)) throw new InvalidOperationException("Azure DevOps did not return the signed-in user ID.");

        var pullRequests = new List<JsonElement>();
        var skip = 0;
        int count;
        do
        {
            var url = $"{baseUrl}/_apis/git/pullrequests?searchCriteria.creatorId={Uri.EscapeDataString(identity)}&searchCriteria.status=active&%24top=100&%24skip={skip}&api-version=7.1";
            using var page = await Api.GetAsync(url, token);
            var items = page.RootElement.Array("value").ToArray();
            count = items.Length;
            pullRequests.AddRange(items.Select(item => item.Clone()));
            skip += count;
        } while (count == 100);

        using var limit = new SemaphoreSlim(6);
        var results = await Task.WhenAll(pullRequests.Select(async item =>
        {
            var project = item.GetProperty("repository").GetProperty("project");
            var projectId = project.Text("id");
            var projectName = project.Text("name");
            if (!Guid.TryParse(projectId, out _) || string.IsNullOrEmpty(projectName))
                throw new InvalidOperationException("Azure DevOps returned a pull request without project details.");
            await limit.WaitAsync();
            try
            {
                var artifact = Uri.EscapeDataString($"vstfs:///CodeReview/CodeReviewId/{projectId}/{item.Number("pullRequestId")}");
                using var evaluations = await Api.GetAsync($"{baseUrl}/{Uri.EscapeDataString(projectId)}/_apis/policy/evaluations?artifactId={artifact}&api-version=7.1-preview.1", token);
                return (PullRequest: ParsePullRequest(item, evaluations.RootElement, org, projectName), Error: ((string Message, bool Transient)?)null);
            }
            catch (Exception ex) when (ex is HttpRequestException or TimeoutException or JsonException)
            {
                AppLog.Write("ado.policy.error", new { organization = org.Name, pullRequest = item.Number("pullRequestId"),
                    errorType = ex.GetType().Name, error = ex.Message });
                return (PullRequest: ParsePullRequest(item, null, org, projectName), Error: ((string Message, bool Transient)?)(ex.Message, Api.IsTransient(ex)));
            }
            finally { limit.Release(); }
        }));
        return (results.Select(r => r.PullRequest).ToList(), results.Where(r => r.Error is not null).Select(r => r.Error!.Value).ToList());
    }

    internal static PullRequest ParsePullRequest(JsonElement pr, JsonElement? evaluations, AdoOrganization org, string projectName)
    {
        var repo = pr.GetProperty("repository");
        var repoName = repo.Text("name");
        var number = pr.Number("pullRequestId");
        var repoUrl = $"https://dev.azure.com/{Uri.EscapeDataString(org.Name)}/{Uri.EscapeDataString(projectName)}/_git/{Uri.EscapeDataString(repoName)}";
        var reviewers = pr.Array("reviewers").Select(r => new Reviewer(
            r.Text("displayName"),
            r.Number("vote") switch { >= 10 => "approved", 5 => "suggestions", -5 => "waiting", <= -10 => "changes", _ => null },
            r.Flag("isRequired"))).ToList();
        var review = reviewers.Any(r => r.Vote == "changes") ? "changes"
            : reviewers.Any(r => r.Vote == "approved") ? "approved" : "pending";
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
        var source = pr.Text("sourceRefName").Replace("refs/heads/", "", StringComparison.Ordinal);
        var target = pr.Text("targetRefName").Replace("refs/heads/", "", StringComparison.Ordinal);
        return new PullRequest("ado", org.Name, $"ado/{org.Name}/{projectName}/{number}", $"{repoUrl}/pullrequest/{number}", repoUrl, null,
            projectName, repoName, number, "author", pr.GetProperty("createdBy").Text("displayName"), pr.Text("title"),
            source, target, DateTimeOffset.Parse(pr.Text("creationDate")), "Created", review, pr.Flag("isDraft"),
            pr.Text("mergeStatus") == "conflicts",
            pr.Text("mergeStatus") == "succeeded" && policies is { Count: > 0 } && policies.All(p => p.State == "success"),
            0, GitHubProvider.Summarize(checks), reviewers, policies);
    }
}
