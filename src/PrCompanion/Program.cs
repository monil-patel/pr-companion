using System.Text.Json;
using System.Text.RegularExpressions;

namespace PrCompanion;

internal static class Program
{
#if DEBUG
    private static readonly AppInfo App = new(
        Name: "PR Companion (Dev)",
        Id: "PrCompanion.Dev",
        OpenLabel: "Open PRs (Dev)",
        Hotkey: Keys.D,
        VirtualHost: "app.prcompanion",
        Resources: typeof(Program).Assembly,
        IsDev: true);
#else
    private static readonly AppInfo App = new(
        Name: "PR Companion",
        Id: "PrCompanion",
        OpenLabel: "Open PRs",
        Hotkey: Keys.P,
        VirtualHost: "app.prcompanion",
        Resources: typeof(Program).Assembly);
#endif

    [STAThread]
    private static void Main()
    {
        var store = new SettingsStore();
        var settings = store.Load();
        var github = new GitHubProvider();
        var ado = new AzureDevOpsProvider();
        var opLock = new SemaphoreSlim(1, 1);
        ProviderResult? lastGithub = null;
        ProviderResult? lastAdo = null;
        Updater.ChannelSource = () => settings.UpdateChannel;

        CompanionApp.Run(App, popup => popup.AppMessage = async (type, m) =>
        {
            var id = m.TryGetProperty("id", out var idEl) && idEl.TryGetInt32(out var num) ? num : (int?)null;
            switch (type)
            {
                case "about":
                    popup.Post(new
                    {
                        type = "data",
                        id,
                        version = Updater.CurrentVersionLabel(App),
                        channel = Updater.NormalizeChannel(settings.UpdateChannel),
                        isDev = App.IsDev,
                        update = Updater.LastCheck,
                    });
                    return;
                case "checkForUpdates":
                    var check = await Updater.QueryAsync(App);
                    popup.Post(new { type = "data", id, update = check });
                    return;
                case "installUpdate":
                    await Updater.InstallAsync(App);
                    popup.Post(new { type = "data", id });
                    return;
                case "confirmUpdate":
                    await Updater.CheckAsync(App, interactive: true);
                    popup.Post(new { type = "data", id });
                    return;
            }

            if (type is "suggestReviewerGroups" or "searchReviewerGroups")
            {
                AdoOrganization org;
                await opLock.WaitAsync();
                try
                {
                    var found = FindOrganization(settings, m.Text("organization"));
                    org = new AdoOrganization { Name = found.Name, Tenant = found.Tenant, Enabled = found.Enabled };
                }
                finally { opLock.Release(); }

                var groups = type == "suggestReviewerGroups"
                    ? await ado.SuggestReviewerGroupsAsync(org)
                    : await ado.SearchReviewerGroupsAsync(org, m.Text("query"));
                popup.Post(new { type = "data", id, groups });
                return;
            }

            if (type == "loadPrDetails")
            {
                var provider = m.Text("provider");
                PrDetails details;
                if (provider == "ado")
                {
                    AdoOrganization org;
                    await opLock.WaitAsync();
                    try
                    {
                        var found = FindOrganization(settings, m.Text("account"));
                        org = new AdoOrganization { Name = found.Name, Tenant = found.Tenant, Enabled = found.Enabled };
                    }
                    finally { opLock.Release(); }

                    details = await ado.LoadDetailsAsync(org, m.Text("projectId"), m.Number("number"));
                }
                else if (provider == "github")
                {
                    details = await github.LoadDetailsAsync(
                        m.Text("host"), m.Text("account"), m.Text("org"), m.Text("repo"), m.Number("number"));
                }
                else
                {
                    throw new InvalidOperationException("Unsupported pull request provider.");
                }

                popup.Post(new { type = "data", id, checks = details.Checks, policies = details.Policies });
                return;
            }

            await opLock.WaitAsync();
            try
            {
                switch (type)
                {
                    case "load":
                        var force = m.Flag("force");
                        var refreshAuth = m.Flag("refreshAuth");
                        var scope = m.Text("provider");
                        var loadGithub = lastGithub is null || !scope.Equals("ado", StringComparison.OrdinalIgnoreCase);
                        var loadAdo = lastAdo is null || !scope.Equals("github", StringComparison.OrdinalIgnoreCase);
                        var ghTask = loadGithub ? github.LoadAsync(settings, force, refreshAuth) : Task.FromResult(lastGithub!);
                        var adoTask = loadAdo ? ado.LoadAsync(settings, force, refreshAuth) : Task.FromResult(lastAdo!);
                        var results = await Task.WhenAll(ghTask, adoTask);
                        lastGithub = results[0];
                        lastAdo = results[1];
                        popup.Post(new
                        {
                            type = "data",
                            id,
                            prs = results.SelectMany(r => r.PullRequests),
                            accounts = results.SelectMany(r => r.Accounts),
                            providers = new { github = results[0].State, ado = results[1].State }
                        });
                        break;
                    case "toggleAccount":
                        MutateSettings(store, settings, () => ToggleAccount(settings, m.Text("accountId"), m.Flag("enabled")));
                        popup.Post(new { type = "data", id });
                        break;
                    case "addOrganization":
                        MutateSettings(store, settings, () => AddOrganization(settings, m.Text("name"), m.Text("tenant")));
                        popup.Post(new { type = "data", id });
                        break;
                    case "removeOrganization":
                        MutateSettings(store, settings, () => RemoveOrganization(settings, m.Text("name")));
                        popup.Post(new { type = "data", id });
                        break;
                    case "addReviewerGroup":
                        MutateSettings(store, settings, () => AddReviewerGroup(settings, m.Text("organization"), m.Text("groupId"), m.Text("name"), m.Text("email")));
                        popup.Post(new { type = "data", id });
                        break;
                    case "removeReviewerGroup":
                        MutateSettings(store, settings, () => RemoveReviewerGroup(settings, m.Text("organization"), m.Text("groupId")));
                        popup.Post(new { type = "data", id });
                        break;
                    case "setUpdateChannel":
                        MutateSettings(store, settings, () => settings.UpdateChannel = Updater.NormalizeChannel(m.Text("channel")));
                        Updater.PublishCheck(null);
                        popup.Post(new { type = "data", id, channel = settings.UpdateChannel });
                        break;
                    default:
                        throw new InvalidOperationException("Unknown app request.");
                }
            }
            finally
            {
                opLock.Release();
            }
        });
    }

    private static void ToggleAccount(AppSettings settings, string id, bool enabled)
    {
        if (id.StartsWith("github:", StringComparison.OrdinalIgnoreCase))
        {
            settings.DisabledAccounts.RemoveAll(s => s.Equals(id, StringComparison.OrdinalIgnoreCase));
            if (!enabled) settings.DisabledAccounts.Add(id);
        }
        else if (id.StartsWith("ado:", StringComparison.OrdinalIgnoreCase))
        {
            var org = settings.Organizations.Find(o => $"ado:{o.Name}".Equals(id, StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidOperationException("Azure DevOps organization was not found.");
            org.Enabled = enabled;
        }
        else throw new InvalidOperationException("Account was not found.");
    }

    private static void AddOrganization(AppSettings settings, string name, string tenant)
    {
        name = name.Trim();
        tenant = tenant.Trim();
        if (!Regex.IsMatch(name, @"^[A-Za-z0-9][A-Za-z0-9-]{0,49}$"))
            throw new InvalidOperationException("Enter a valid Azure DevOps organization name.");
        if (tenant.Length > 0 && !Regex.IsMatch(tenant, @"^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$"))
            throw new InvalidOperationException("Enter a valid Azure tenant ID or domain.");
        if (settings.Organizations.Any(o => o.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
            throw new InvalidOperationException("This organization is already in Settings.");
        settings.Organizations.Add(new AdoOrganization { Name = name, Tenant = tenant.Length > 0 ? tenant : null });
    }

    private static void RemoveOrganization(AppSettings settings, string name)
    {
        if (settings.Organizations.RemoveAll(o => o.Name.Equals(name, StringComparison.OrdinalIgnoreCase)) == 0)
            throw new InvalidOperationException("Azure DevOps organization was not found.");
    }

    private static AdoOrganization FindOrganization(AppSettings settings, string name) =>
        settings.Organizations.Find(o => o.Name.Equals(name.Trim(), StringComparison.OrdinalIgnoreCase))
            ?? throw new InvalidOperationException("Azure DevOps organization was not found.");

    internal static void AddReviewerGroup(AppSettings settings, string orgName, string groupId, string name, string email)
    {
        var org = FindOrganization(settings, orgName);
        groupId = groupId.Trim();
        name = name.Trim();
        email = email.Trim();
        if (!Guid.TryParse(groupId, out var guid) || guid == Guid.Empty)
            throw new InvalidOperationException("Reviewer group ID must be a valid GUID.");
        if (name.Length == 0)
            throw new InvalidOperationException("Reviewer group name is required.");
        var existing = org.ReviewerGroups.Find(g => g.Id.Equals(groupId, StringComparison.OrdinalIgnoreCase));
        if (existing is not null)
        {
            existing.Name = name;
            existing.Email = email.Length > 0 ? email : existing.Email;
            return;
        }
        org.ReviewerGroups.Add(new AdoReviewerGroup { Id = guid.ToString(), Name = name, Email = email.Length > 0 ? email : null });
    }

    internal static void RemoveReviewerGroup(AppSettings settings, string orgName, string groupId)
    {
        var org = FindOrganization(settings, orgName);
        if (org.ReviewerGroups.RemoveAll(g => g.Id.Equals(groupId.Trim(), StringComparison.OrdinalIgnoreCase)) == 0)
            throw new InvalidOperationException("Reviewer group was not found.");
    }

    private static void MutateSettings(SettingsStore store, AppSettings settings, Action change)
    {
        var saved = JsonSerializer.Serialize(settings, SettingsStore.JsonOptions);
        try
        {
            change();
            store.Save(settings);
        }
        catch
        {
            var old = JsonSerializer.Deserialize<AppSettings>(saved, SettingsStore.JsonOptions)!;
            settings.DisabledAccounts = old.DisabledAccounts;
            settings.Organizations = old.Organizations;
            settings.UpdateChannel = old.UpdateChannel;
            throw;
        }
    }
}
