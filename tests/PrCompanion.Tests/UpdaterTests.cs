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
}
