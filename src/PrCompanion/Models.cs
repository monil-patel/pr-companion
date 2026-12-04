namespace PrCompanion;

internal sealed class AppSettings
{
    public List<string> DisabledAccounts { get; set; } = [];
    public List<AdoOrganization> Organizations { get; set; } = [];
}

internal sealed class AdoOrganization
{
    public string Name { get; set; } = "";
    public string? Tenant { get; set; }
    public bool Enabled { get; set; } = true;
}

internal sealed record Account(string Id, string Provider, string Label, bool Ok, bool Enabled, string Scope, string? Fix = null);
internal sealed record ProviderState(bool Ok, string? Message = null, string? Fix = null, DateTimeOffset? LastSuccess = null, string Status = "ready");
internal sealed record Reviewer(string Name, string? Vote, bool Required = false);
internal sealed record CheckItem(string Name, string State, string? Duration = null);
internal sealed record Checks(string State, int Total, int Failed, int Passed, List<CheckItem> Items);
internal sealed record Policy(string Name, string State, string? Note = null);
internal sealed record PullRequest(
    string Provider, string Account, string Key, string Url, string RepoUrl, string? ChecksUrl,
    string Org, string Repo, int Number, string Role, string Author, string Title,
    string Head, string Base, DateTimeOffset Updated, string DateLabel, string Review,
    bool Draft, bool Conflicts, bool MergeReady, int Unresolved, Checks Checks, List<Reviewer> Reviewers,
    List<Policy>? Policies = null);

internal sealed record ProviderResult(List<PullRequest> PullRequests, List<Account> Accounts, ProviderState State);
