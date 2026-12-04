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

        CompanionApp.Run(App, popup => popup.AppMessage = async (type, m) =>
        {
            var id = m.TryGetProperty("id", out var idEl) && idEl.TryGetInt32(out var num) ? num : (int?)null;
            await opLock.WaitAsync();
            try
            {
                switch (type)
                {
                    case "load":
                        var force = m.Flag("force");
                        var results = await Task.WhenAll(github.LoadAsync(settings, force), ado.LoadAsync(settings, force));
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
            throw;
        }
    }
}
