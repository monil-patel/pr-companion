using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class UpdaterTests
{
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
}
