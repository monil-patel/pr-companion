using System.Diagnostics;
using System.IO.Compression;
using System.Runtime.InteropServices;
using Updatum;

namespace PrCompanion;

internal static class Updater
{
    private const string RepoOwner = "monil-patel";
    private const string RepoName = "pr-companion";
    private static UpdatumManager? manager;
    private static bool busy;

    internal static UpdatumManager CreateManager(AppInfo app, Architecture architecture) =>
        new(RepoOwner, RepoName, app.Resources.GetName().Version)
        {
            FetchOnlyLatestRelease = true,
            AssetRegexPattern = architecture switch
            {
                Architecture.X64 => @"^PrCompanion-v\d+\.\d+\.\d+-win-x64\.zip$",
                Architecture.Arm64 => @"^PrCompanion-v\d+\.\d+\.\d+-win-arm64\.zip$",
                _ => throw new PlatformNotSupportedException("Updates require x64 or ARM64 Windows."),
            },
            AssetExtensionFilter = ".zip",
            InstallUpdateSingleFileExecutableName = "PrCompanion",
        };

    internal static void ValidateArchive(string path, string exeId = "PrCompanion")
    {
        using var archive = ZipFile.OpenRead(path);
        if (archive.GetEntry(exeId + ".exe") is null)
            throw new InvalidDataException($"The update package is missing {exeId}.exe. No files were changed.");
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
            manager ??= CreateManager(app, RuntimeInformation.ProcessArchitecture);
            if (!interactive) await Task.Delay(TimeSpan.FromSeconds(5));
            var available = await manager.CheckForUpdatesAsync();
            if (!available)
            {
                if (interactive)
                {
                    var current = app.Resources.GetName().Version;
                    var ver = current is null ? "" : $" (v{current.Major}.{current.Minor}.{current.Build})";
                    MessageBox.Show($"You're on the latest version{ver}.", app.Name);
                }
                return;
            }

            if (manager.LatestRelease is null || manager.GetCompatibleReleaseAsset(manager.LatestRelease) is null)
            {
                if (interactive) MessageBox.Show($"No compatible {app.Name} update is available for this PC.", app.Name);
                return;
            }

            var tag = manager.LatestRelease.TagName ?? "a new version";
            AppLog.Write("updater.available", new { tag });
            var notes = manager.GetChangelog(true) ?? "";
            if (notes.Length > 800) notes = notes[..800] + "…";
            var prompt = string.IsNullOrWhiteSpace(notes)
                ? $"{app.Name} {tag} is available.\n\nUpdate and restart now?"
                : $"{app.Name} {tag} is available.\n\n{notes}\n\nUpdate and restart now?";
            var answer = MessageBox.Show(prompt, "Update available", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer != DialogResult.Yes) return;

            installing = true;
            var download = await manager.DownloadUpdateAsync()
                ?? throw new IOException("The update could not be downloaded.");
            ValidateArchive(download.FilePath, app.Id);
            AppLog.Write("updater.install", new { tag, path = download.FilePath });
            if (!await manager.InstallUpdateAsync(download))
                throw new IOException("The update could not be installed.");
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
