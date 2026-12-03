using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace PrCompanion;

internal static class AppLog
{
    private static readonly object Gate = new();
    public static string FilePath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "PrCompanion", "logs", "app.log");

    public static void Write(string name, object? details = null)
    {
        var entry = JsonSerializer.Serialize(new
        {
            time = DateTimeOffset.UtcNow,
            pid = Environment.ProcessId,
            name,
            details
        });
        lock (Gate)
        {
            try
            {
                Append(FilePath, entry);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Trace.TraceError($"Could not write PR Companion log: {ex.Message}");
            }
        }
    }

    internal static void Append(string path, string entry, long maxBytes = 1024 * 1024)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (File.Exists(path) && new FileInfo(path).Length + Encoding.UTF8.GetByteCount(entry) + Environment.NewLine.Length > maxBytes)
            File.Move(path, path + ".1", overwrite: true);
        File.AppendAllText(path, entry + Environment.NewLine);
    }
}
