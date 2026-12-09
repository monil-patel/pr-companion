namespace PrCompanion;

internal sealed class HiddenRule
{
    public string Type { get; set; } = "";
    public string Match { get; set; } = "exact";
    public string Scope { get; set; } = "all";
    public string Provider { get; set; } = "";
    public string? Account { get; set; }
    public string Value { get; set; } = "";
    public string? Label { get; set; }
    public string? AuthorId { get; set; }
    public string? AuthorUniqueName { get; set; }
}

internal static class HiddenRuleMatcher
{
    public static HiddenRule Normalize(HiddenRule input)
    {
        var type = (input.Type ?? "").Trim().ToLowerInvariant();
        if (type is not ("author" or "repository"))
            throw new InvalidOperationException("Hidden rule type must be author or repository.");

        var match = string.Equals((input.Match ?? "").Trim(), "contains", StringComparison.OrdinalIgnoreCase)
            ? "contains"
            : "exact";
        if (type == "repository" && match == "contains")
            throw new InvalidOperationException("Repository rules must match an exact repository URL.");

        var scope = match == "contains"
            ? "review"
            : string.Equals((input.Scope ?? "").Trim(), "review", StringComparison.OrdinalIgnoreCase)
                ? "review"
                : "all";
        var provider = (input.Provider ?? "").Trim().ToLowerInvariant();
        if (provider.Length > 0 && provider is not ("github" or "ado"))
            throw new InvalidOperationException("Hidden rule provider must be github or ado.");

        var value = (input.Value ?? "").Trim();
        if (type == "repository")
            value = value.TrimEnd('/');
        if (value.Length == 0)
            throw new InvalidOperationException("Hidden rule value is required.");

        var account = string.IsNullOrWhiteSpace(input.Account) ? null : input.Account.Trim();
        if (type == "author" && match == "exact")
        {
            if (provider.Length == 0 || account is null)
                throw new InvalidOperationException("Exact author rules require a provider and account.");
        }
        else if (type == "repository")
        {
            if (provider.Length == 0)
                throw new InvalidOperationException("Repository rules require a provider.");
            account = null;
        }
        else if (provider.Length == 0)
        {
            account = null;
        }

        var label = string.IsNullOrWhiteSpace(input.Label) ? value : input.Label.Trim();
        var authorId = type == "author" && match == "exact" && !string.IsNullOrWhiteSpace(input.AuthorId)
            ? input.AuthorId.Trim()
            : null;
        var authorUniqueName = type == "author" && match == "exact" && !string.IsNullOrWhiteSpace(input.AuthorUniqueName)
            ? input.AuthorUniqueName.Trim()
            : null;

        return new HiddenRule
        {
            Type = type,
            Match = match,
            Scope = scope,
            Provider = provider,
            Account = account,
            Value = value,
            Label = label,
            AuthorId = authorId,
            AuthorUniqueName = authorUniqueName,
        };
    }

    public static bool TryNormalize(HiddenRule? input, out HiddenRule normalized)
    {
        if (input is null)
        {
            normalized = null!;
            return false;
        }
        try
        {
            normalized = Normalize(input);
            return true;
        }
        catch (InvalidOperationException)
        {
            normalized = null!;
            return false;
        }
    }

    public static string Key(HiddenRule rule)
    {
        var type = (rule.Type ?? "").Trim().ToLowerInvariant();
        var match = string.Equals((rule.Match ?? "").Trim(), "contains", StringComparison.OrdinalIgnoreCase)
            ? "contains"
            : "exact";
        var scope = match == "contains"
            ? "review"
            : string.Equals((rule.Scope ?? "").Trim(), "review", StringComparison.OrdinalIgnoreCase)
                ? "review"
                : "all";
        var provider = (rule.Provider ?? "").Trim().ToLowerInvariant();
        var account = type == "author" ? (rule.Account ?? "").Trim().ToLowerInvariant() : "";
        var value = (rule.Value ?? "").Trim();
        if (type == "repository")
            value = value.TrimEnd('/');
        value = value.ToLowerInvariant();
        return $"{type}\u001f{match}\u001f{scope}\u001f{provider}\u001f{account}\u001f{value}";
    }

    public static bool IsHidden(
        string provider,
        string account,
        string role,
        string author,
        string? authorId,
        string? authorUniqueName,
        string repoUrl,
        IReadOnlyList<HiddenRule>? rules)
    {
        if (rules is null || rules.Count == 0) return false;
        for (var i = 0; i < rules.Count; i++)
        {
            if (Matches(rules[i], provider, account, role, author, authorId, authorUniqueName, repoUrl))
                return true;
        }
        return false;
    }

    public static bool IsHidden(PullRequest pr, IReadOnlyList<HiddenRule>? rules) =>
        IsHidden(pr.Provider, pr.Account, pr.Role, pr.Author, pr.AuthorId, pr.AuthorUniqueName, pr.RepoUrl, rules);

    private static bool Matches(
        HiddenRule rule,
        string provider,
        string account,
        string role,
        string author,
        string? authorId,
        string? authorUniqueName,
        string repoUrl)
    {
        var value = (rule.Value ?? "").Trim();
        if (value.Length == 0) return false;

        var match = string.Equals((rule.Match ?? "").Trim(), "contains", StringComparison.OrdinalIgnoreCase)
            ? "contains"
            : "exact";
        var scope = match == "contains" || string.Equals((rule.Scope ?? "").Trim(), "review", StringComparison.OrdinalIgnoreCase)
            ? "review"
            : "all";
        if (scope == "review" && !string.Equals(role, "reviewer", StringComparison.OrdinalIgnoreCase))
            return false;

        var ruleProvider = (rule.Provider ?? "").Trim();
        if (ruleProvider.Length > 0 && !string.Equals(ruleProvider, provider, StringComparison.OrdinalIgnoreCase))
            return false;

        var type = (rule.Type ?? "").Trim();
        if (string.Equals(type, "repository", StringComparison.OrdinalIgnoreCase))
        {
            if (ruleProvider.Length == 0) return false;
            return string.Equals((repoUrl ?? "").Trim().TrimEnd('/'), value.TrimEnd('/'), StringComparison.OrdinalIgnoreCase);
        }

        if (!string.Equals(type, "author", StringComparison.OrdinalIgnoreCase))
            return false;

        var ruleAccount = (rule.Account ?? "").Trim();
        if (ruleAccount.Length > 0 && !string.Equals(ruleAccount, account, StringComparison.OrdinalIgnoreCase))
            return false;

        if (match == "contains")
        {
            return (!string.IsNullOrEmpty(author) && author.Contains(value, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrEmpty(authorUniqueName) && authorUniqueName.Contains(value, StringComparison.OrdinalIgnoreCase));
        }

        if (ruleProvider.Length == 0 || ruleAccount.Length == 0)
            return false;

        if (!string.IsNullOrWhiteSpace(rule.AuthorId) && !string.IsNullOrWhiteSpace(authorId)
            && string.Equals(rule.AuthorId.Trim(), authorId.Trim(), StringComparison.OrdinalIgnoreCase))
            return true;

        if (!string.IsNullOrWhiteSpace(rule.AuthorUniqueName) && !string.IsNullOrWhiteSpace(authorUniqueName)
            && string.Equals(rule.AuthorUniqueName.Trim(), authorUniqueName.Trim(), StringComparison.OrdinalIgnoreCase))
            return true;

        return !string.IsNullOrEmpty(author) && string.Equals(author, value, StringComparison.OrdinalIgnoreCase);
    }
}
