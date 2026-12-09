namespace PrCompanion;

internal sealed class AppSettings
{
    public List<string> DisabledAccounts { get; set; } = [];
    public List<AdoOrganization> Organizations { get; set; } = [];
    public List<HiddenRule> HiddenRules { get; set; } = [];
    public string UpdateChannel { get; set; } = Updater.Stable;
}

internal sealed class AdoOrganization
{
    public string Name { get; set; } = "";
    public string? Tenant { get; set; }
    public bool Enabled { get; set; } = true;
    public List<AdoReviewerGroup> ReviewerGroups { get; set; } = [];
}

internal sealed class AdoReviewerGroup
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Email { get; set; }
}

internal sealed record AdoReviewerGroupSuggestion(string Id, string Name, string? Email, string Source);

internal sealed record Account(string Id, string Provider, string Label, bool Ok, bool Enabled, string Scope, string? Fix = null, List<AdoReviewerGroup>? ReviewerGroups = null);
internal sealed record ProviderState(bool Ok, string? Message = null, string? Fix = null, DateTimeOffset? LastSuccess = null, string Status = "ready", bool Truncated = false);
internal sealed record Reviewer(string Name, string? Vote, bool Required = false);
internal sealed record CheckItem(string Name, string State, string? Duration = null);
internal sealed record Checks(string State, int Total, int Failed, int Passed, List<CheckItem> Items);
internal sealed record Policy(string Name, string State, string? Note = null);
internal sealed record PrDetails(Checks Checks, List<Policy>? Policies = null);
internal sealed record PullRequest(
    string Provider, string Account, string Key, string Url, string RepoUrl, string? ChecksUrl,
    string Org, string Repo, int Number, string Role, string Author, string Title,
    string Head, string Base, DateTimeOffset Updated, string DateLabel, string Review,
    bool Draft, bool Conflicts, bool MergeReady, int Unresolved, Checks Checks, List<Reviewer> Reviewers,
    List<Policy>? Policies = null, string? ReviewAssignment = null, List<string>? RequestedGroups = null,
    string? MyVote = null, bool GroupApproved = false, bool DetailsLoaded = true,
    string? ProjectId = null, string? Host = null, string? AuthorAvatarUrl = null,
    string? AuthorId = null, string? AuthorUniqueName = null);

internal sealed record ProviderResult(List<PullRequest> PullRequests, List<Account> Accounts, ProviderState State);
