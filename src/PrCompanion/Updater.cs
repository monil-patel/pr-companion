using System.Diagnostics;
using System.IO.Compression;
using System.Runtime.InteropServices;
using Updatum;

namespace PrCompanion;

internal sealed record UpdateCheck(string Current, string Channel, bool Available, string? Latest = null, string? Notes = null, string? Url = null);

internal static class Updater
{
    private const string RepoOwner = "monil-patel";
    private const string RepoName = "pr-companion";
    internal const string Stable = "stable";
    internal const string Beta = "beta";
    private static UpdatumManager? manager;
    private static string? managerChannel;
    private static bool busy;
    private static UpdateCheck? lastCheck;
    internal static event Action<UpdateCheck?>? CheckChanged;
    internal static UpdateCheck? LastCheck =>
        lastCheck?.Channel == NormalizeChannel(ChannelSource()) ? lastCheck : null;

    internal static void PublishCheck(UpdateCheck? check)
    {
        if (check is not null && check.Channel != NormalizeChannel(ChannelSource())) return;
        lastCheck = check;
        CheckChanged?.Invoke(check);
    }

    // Read on every check so a channel change in Settings applies without a restart.
    public static Func<string> ChannelSource { get; set; } = () => Stable;
    internal static Action<AppInfo> ExitHandler { get; set; } = app =>
    {
        if (!CompanionApp.RequestExit(app.Id)) Application.Exit();
    };

    internal static string NormalizeChannel(string? channel) =>
        string.Equals(channel, Beta, StringComparison.OrdinalIgnoreCase) ? Beta : Stable;

    internal static string CurrentVersionLabel(AppInfo app)
    {
        var v = app.Resources.GetName().Version;
        return v is null ? "unknown" : $"{v.Major}.{v.Minor}.{v.Build}";
    }

    internal static UpdatumManager CreateManager(AppInfo app, Architecture architecture, string channel = Stable)
    {
        var beta = NormalizeChannel(channel) == Beta;
        return new(RepoOwner, RepoName, app.Resources.GetName().Version)
        {
            // Stable uses GitHub's "latest" release, which never points at a prerelease.
            // Beta lists all releases so prereleases are eligible too.
            FetchOnlyLatestRelease = !beta,
            AllowPreReleases = beta,
            AssetRegexPattern = architecture switch
            {
                Architecture.X64 => @"^PrCompanion-v\d+\.\d+\.\d+-win-x64\.zip$",
                Architecture.Arm64 => @"^PrCompanion-v\d+\.\d+\.\d+-win-arm64\.zip$",
                _ => throw new PlatformNotSupportedException("Updates require x64 or ARM64 Windows."),
            },
            AssetExtensionFilter = ".zip",
            InstallUpdateSingleFileExecutableName = "PrCompanion",
        };
    }

    internal static void ValidateArchive(string path, string exeId = "PrCompanion")
    {
        using var archive = ZipFile.OpenRead(path);
        if (archive.GetEntry(exeId + ".exe") is null)
            throw new InvalidDataException($"The update package is missing {exeId}.exe. No files were changed.");
    }

    private static UpdatumManager GetManager(AppInfo app)
    {
        var channel = NormalizeChannel(ChannelSource());
        if (manager is null || managerChannel != channel)
        {
            manager?.Dispose();
            manager = CreateManager(app, RuntimeInformation.ProcessArchitecture, channel);
            managerChannel = channel;
        }
        return manager;
    }

    private static string ReleaseNotes(UpdatumManager m)
    {
        var notes = m.GetChangelog(true) ?? "";
        return notes.Length > 800 ? notes[..800] + "…" : notes;
    }

    public static async Task<UpdateCheck> QueryAsync(AppInfo app)
    {
        if (busy) throw new InvalidOperationException("An update check is already running.");
        busy = true;
        try
        {
            var m = GetManager(app);
            var current = CurrentVersionLabel(app);
            var available = await m.CheckForUpdatesAsync()
                && m.LatestRelease is not null
                && m.GetCompatibleReleaseAsset(m.LatestRelease) is not null;
            AppLog.Write("updater.query", new { channel = managerChannel, available, tag = m.LatestRelease?.TagName });
            var check = available
                ? new UpdateCheck(current, managerChannel!, true, m.LatestRelease!.TagName, ReleaseNotes(m), m.LatestRelease.HtmlUrl)
                : new UpdateCheck(current, managerChannel!, false);
            PublishCheck(check);
            return check;
        }
        catch (Exception ex)
        {
            AppLog.Write("updater.error", new { interactive = true, installing = false, error = ex.Message });
            throw;
        }
        finally
        {
            busy = false;
        }
    }

    public static async Task InstallAsync(AppInfo app)
    {
        if (busy) throw new InvalidOperationException("An update check is already running.");
        busy = true;
        try
        {
            var m = GetManager(app);
            if (!m.IsUpdateAvailable && !await m.CheckForUpdatesAsync())
                throw new InvalidOperationException("No update is available.");
            await DownloadAndInstallAsync(app, m);
        }
        catch (Exception ex)
        {
            AppLog.Write("updater.error", new { interactive = true, installing = true, error = ex.Message });
            throw;
        }
        finally
        {
            busy = false;
        }
    }

    private static async Task DownloadAndInstallAsync(AppInfo app, UpdatumManager m)
    {
        var tag = m.LatestRelease?.TagName;
        var download = await m.DownloadUpdateAsync()
            ?? throw new IOException("The update could not be downloaded.");
        ValidateArchive(download.FilePath, app.Id);
        AppLog.Write("updater.install", new { tag, channel = managerChannel, path = download.FilePath });
        // Avoid Updatum's hard Environment.Exit(0) so TrayContext disposes WebView2 cleanly before the relaunch.
        if (!await m.InstallUpdateAsync(download, forceTerminate: false))
            throw new IOException("The update could not be installed.");
        ExitHandler(app);
    }

    public static async Task CheckAsync(AppInfo app, bool interactive)
    {
        if (busy) return;
        if (!interactive && (app.IsDev || Debugger.IsAttached || Environment.GetEnvironmentVariable("PR_COMPANION_DISABLE_UPDATES") == "1"))
            return;

        busy = true;
        var installing = false;
        try
        {
            if (!interactive) await Task.Delay(TimeSpan.FromSeconds(5));
            var m = GetManager(app);
            var available = await m.CheckForUpdatesAsync();
            if (!available)
            {
                PublishCheck(new UpdateCheck(CurrentVersionLabel(app), managerChannel!, false));
                if (interactive)
                    MessageBox.Show($"You're on the latest version (v{CurrentVersionLabel(app)}).", app.Name);
                return;
            }

            if (m.LatestRelease is null || m.GetCompatibleReleaseAsset(m.LatestRelease) is null)
            {
                PublishCheck(new UpdateCheck(CurrentVersionLabel(app), managerChannel!, false));
                if (interactive) MessageBox.Show($"No compatible {app.Name} update is available for this PC.", app.Name);
                return;
            }

            var tag = m.LatestRelease.TagName ?? "a new version";
            AppLog.Write("updater.available", new { tag, channel = managerChannel });
            var notes = ReleaseNotes(m);
            PublishCheck(new UpdateCheck(CurrentVersionLabel(app), managerChannel!, true, tag, notes, m.LatestRelease.HtmlUrl));
            if (!interactive) return;

            var prompt = string.IsNullOrWhiteSpace(notes)
                ? $"{app.Name} {tag} is available.\n\nUpdate and restart now?"
                : $"{app.Name} {tag} is available.\n\n{notes}\n\nUpdate and restart now?";
            var answer = MessageBox.Show(prompt, "Update available", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer != DialogResult.Yes) return;

            installing = true;
            await DownloadAndInstallAsync(app, m);
        }
        catch (Exception ex)
        {
            AppLog.Write("updater.error", new { interactive, installing, error = ex.Message });
            if (interactive || installing)
                MessageBox.Show("Couldn't check for updates:\n" + ex.Message, app.Name);
        }
        finally
        {
            busy = false;
        }
    }
}