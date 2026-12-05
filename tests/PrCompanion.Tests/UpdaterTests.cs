using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class UpdaterTests
{
    [Fact]
    public void UpdateNotificationRetainsLatestCheckAndClearsOnChannelChange()
    {
        var originalSource = Updater.ChannelSource;
        var originalCheck = Updater.LastCheck;
        var channel = Updater.Stable;
        var notifications = new List<UpdateCheck?>();
        void OnChanged(UpdateCheck? check) => notifications.Add(check);
        Updater.ChannelSource = () => channel;
        Updater.CheckChanged += OnChanged;
        try
        {
            var check = new UpdateCheck("1.0.0", Updater.Stable, true, "v1.0.1");
            Updater.PublishCheck(check);
            Assert.Same(check, Updater.LastCheck);
            Assert.Single(notifications);
            Assert.Same(check, notifications[0]);

            channel = Updater.Beta;
            Assert.Null(Updater.LastCheck);
            Updater.PublishCheck(null);
            Assert.Null(notifications[^1]);

            Updater.PublishCheck(check);
            Assert.Null(Updater.LastCheck);
            Assert.Equal(2, notifications.Count);

            var current = new UpdateCheck("1.0.0", Updater.Beta, false);
            Updater.PublishCheck(current);
            Assert.Same(current, Updater.LastCheck);
            Assert.False(notifications[^1]!.Available);
        }
        finally
        {
            Updater.CheckChanged -= OnChanged;
            Updater.ChannelSource = originalSource;
            Updater.PublishCheck(originalCheck);
        }
    }

    [Theory]
    [InlineData(Architecture.X64, "PrCompanion-v0.1.0-win-x64.zip", true)]
    [InlineData(Architecture.X64, "PrCompanion-v0.1.0-win-arm64.zip", false)]
    [InlineData(Architecture.Arm64, "PrCompanion-v0.1.0-win-arm64.zip", true)]
    [InlineData(Architecture.Arm64, "PrCompanion-v0.1.0-win-x64.zip", false)]
    [InlineData(Architecture.X64, "OtherApp-v0.1.0-win-x64.zip", false)]
    [InlineData(Architecture.X64, "PrCompanion-v0.1.0-win-x64.exe", false)]
    public void SelectsOnlyMatchingArchitectureZip(Architecture architecture, string asset, bool expected)
    {
        var app = new AppInfo("PR Companion", "PrCompanion", "Open PRs", Keys.P, "app.prcompanion", typeof(Updater).Assembly);
        var manager = Updater.CreateManager(app, architecture);

        Assert.Equal(expected, manager.AssetRegex!.IsMatch(asset));
        Assert.Equal(app.Resources.GetName().Version, manager.CurrentVersion);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ValidateArchiveRequiresExecutable(bool includeExe)
    {
        var path = Path.GetTempFileName();
        try
        {
            using (var zip = ZipFile.Open(path, ZipArchiveMode.Update))
            {
                zip.CreateEntry("README.md");
                if (includeExe) zip.CreateEntry("PrCompanion.exe");
            }

            if (includeExe) Updater.ValidateArchive(path);
            else Assert.Throws<InvalidDataException>(() => Updater.ValidateArchive(path));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void DevAppUsesSeparateDataFolderAndRendersBadgedIcon()
    {
        var prod = new AppInfo("PR Companion", "PrCompanion", "Open PRs", Keys.P, "app.prcompanion", typeof(Updater).Assembly);
        var dev = new AppInfo("PR Companion (Dev)", "PrCompanion.Dev", "Open PRs (Dev)", Keys.D, "app.prcompanion", typeof(Updater).Assembly, IsDev: true);

        Assert.NotEqual(prod.DataFolder, dev.DataFolder);
        using var prodIcon = prod.LoadIcon();
        using var devIcon = dev.LoadIcon();
        using var prodBmp = prodIcon.ToBitmap();
        using var devBmp = devIcon.ToBitmap();
        var prodCorner = prodBmp.GetPixel(6, 6);
        var devCorner = devBmp.GetPixel(6, 6);
        Assert.True(prodCorner.B > 180 && prodCorner.B > prodCorner.R, $"Expected azure prod tile, got {prodCorner}");
        Assert.True(devCorner.R > 200 && devCorner.R > devCorner.B * 2, $"Expected orange dev tile, got {devCorner}");
        Assert.Equal("PrCompanion", Updater.CreateManager(dev, Architecture.Arm64).InstallUpdateSingleFileExecutableName);
    }

    [Theory]
    [InlineData("stable", true, false)]
    [InlineData("beta", false, true)]
    [InlineData("BETA", false, true)]
    [InlineData("unknown", true, false)]
    [InlineData(null, true, false)]
    public void ChannelControlsPrereleaseEligibility(string? channel, bool latestOnly, bool allowPrereleases)
    {
        var app = new AppInfo("PR Companion", "PrCompanion", "Open PRs", Keys.P, "app.prcompanion", typeof(Updater).Assembly);
        var manager = Updater.CreateManager(app, Architecture.X64, Updater.NormalizeChannel(channel));

        Assert.Equal(latestOnly, manager.FetchOnlyLatestRelease);
        Assert.Equal(allowPrereleases, manager.AllowPreReleases);
    }

    [Fact]
    public void IsTransientWebViewLockMatchesBusyAndSharingViolationHResults()
    {
        Assert.True(CompanionApp.IsTransientWebViewLock(new COMException("Resource in use", CompanionApp.HResultResourceInUse)));
        Assert.True(CompanionApp.IsTransientWebViewLock(new COMException("Sharing violation", CompanionApp.HResultSharingViolation)));
        Assert.True(CompanionApp.IsTransientWebViewLock(
            new InvalidOperationException("wrapped", new COMException("Resource in use", CompanionApp.HResultResourceInUse))));
        Assert.False(CompanionApp.IsTransientWebViewLock(new COMException("Access denied", unchecked((int)0x80070005))));
        Assert.False(CompanionApp.IsTransientWebViewLock(new InvalidOperationException("other")));
    }

    [Fact]
    public async Task RunWithWebViewRetryRecoversAfterTransientResourceInUse()
    {
        var attempts = 0;
        var retriedAttempts = new List<int>();
        var delays = new[] { TimeSpan.FromMilliseconds(1), TimeSpan.FromMilliseconds(1), TimeSpan.FromMilliseconds(1) };

        var result = await CompanionApp.RunWithWebViewRetryAsync(
            _ =>
            {
                attempts++;
                if (attempts < 3)
                    throw new COMException("The requested resource is in use.", CompanionApp.HResultResourceInUse);
                return Task.FromResult("ready");
            },
            delays: delays,
            onRetry: (attempt, _, _) => retriedAttempts.Add(attempt));

        Assert.Equal("ready", result);
        Assert.Equal(3, attempts);
        Assert.Equal([1, 2], retriedAttempts);
    }

    [Fact]
    public async Task RunWithWebViewRetryDoesNotRetryNonTransientErrorsAndRethrowsAfterExhaustion()
    {
        var nonTransientAttempts = 0;
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            CompanionApp.RunWithWebViewRetryAsync<int>(
                _ =>
                {
                    nonTransientAttempts++;
                    throw new InvalidOperationException("boom");
                },
                delays: [TimeSpan.FromMilliseconds(1), TimeSpan.FromMilliseconds(1)]));
        Assert.Equal(1, nonTransientAttempts);

        var transientAttempts = 0;
        var ex = await Assert.ThrowsAsync<COMException>(() =>
            CompanionApp.RunWithWebViewRetryAsync<int>(
                _ =>
                {
                    transientAttempts++;
                    throw new COMException("The requested resource is in use.", CompanionApp.HResultResourceInUse);
                },
                delays: [TimeSpan.FromMilliseconds(1), TimeSpan.FromMilliseconds(1)]));
        Assert.Equal(3, transientAttempts);
        Assert.Equal(CompanionApp.HResultResourceInUse, ex.HResult);
    }

    [Fact]
    public async Task RunWithWebViewRetryCancelsDuringBackoff()
    {
        using var cts = new CancellationTokenSource();
        var attempts = 0;

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            CompanionApp.RunWithWebViewRetryAsync<int>(
                _ =>
                {
                    attempts++;
                    throw new COMException("The requested resource is in use.", CompanionApp.HResultResourceInUse);
                },
                delays: [TimeSpan.FromSeconds(10)],
                onRetry: (_, _, _) => cts.Cancel(),
                cancellationToken: cts.Token));

        Assert.Equal(1, attempts);
    }

    [Fact]
    public void RequestExitSignalsMatchingWaitHandleOnly()
    {
        var id = $"PrCompanion.Test.{Guid.NewGuid():N}";
        Assert.False(CompanionApp.RequestExit(id));

        using var exitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, CompanionApp.ExitSignalName(id));
        Assert.True(CompanionApp.RequestExit(id));
        Assert.True(exitSignal.WaitOne(TimeSpan.FromSeconds(1)));
    }
}
