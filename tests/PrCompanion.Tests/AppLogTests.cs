using System.Text.Json;
using PrCompanion;
using Xunit;

namespace PrCompanion.Tests;

public sealed class AppLogTests
{
    [Fact]
    public void PreservesLineBoundariesAndRotatesOnlyTheLatestLog()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"pr-companion-log-{Guid.NewGuid():N}");
        var path = Path.Combine(directory, "app.log");
        try
        {
            var first = JsonSerializer.Serialize(new { message = "First\nerror" });
            var second = JsonSerializer.Serialize(new { message = "Second error" });
            var third = JsonSerializer.Serialize(new { message = "Third error" });
            AppLog.Append(path, first);
            AppLog.Append(path, second);
            Assert.Equal(2, File.ReadAllLines(path).Length);

            AppLog.Append(path, third, maxBytes: new FileInfo(path).Length);
            Assert.Equal(new[] { third }, File.ReadAllLines(path));
            Assert.Equal(new[] { first, second }, File.ReadAllLines(path + ".1"));

            AppLog.Append(path, first, maxBytes: new FileInfo(path).Length);
            Assert.Equal(new[] { first }, File.ReadAllLines(path));
            Assert.Equal(new[] { third }, File.ReadAllLines(path + ".1"));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public void EmbedsWebAssetsAndIconWithNormalizedResourceNames()
    {
        var names = typeof(AppLog).Assembly.GetManifestResourceNames();
        foreach (var expected in new[]
        {
            "app.ico",
            "wwwroot/index.html",
            "wwwroot/app.css",
            "wwwroot/app.js",
            "wwwroot/icons/github.svg",
            "wwwroot/icons/azure-devops.svg",
        })
            Assert.Contains(expected, names);
    }
}
