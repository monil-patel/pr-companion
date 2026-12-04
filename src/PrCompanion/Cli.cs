using System.Diagnostics;

namespace PrCompanion;

internal static class Cli
{
    public static bool IsAvailable(string executable)
    {
        var path = Environment.GetEnvironmentVariable("PATH") ?? "";
        var extensions = (Environment.GetEnvironmentVariable("PATHEXT") ?? ".EXE;.CMD;.BAT")
            .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        foreach (var dir in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var trimmed = dir.Trim('"');
            if (trimmed.Length == 0) continue;
            if (File.Exists(Path.Combine(trimmed, executable))) return true;
            foreach (var ext in extensions)
                if (File.Exists(Path.Combine(trimmed, executable + ext))) return true;
        }
        return false;
    }

    public static async Task<string> RunAsync(string executable, params string[] arguments)
    {
        var isBatch = executable.Equals("az", StringComparison.OrdinalIgnoreCase);
        var start = new ProcessStartInfo
        {
            FileName = isBatch ? Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe" : executable,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        if (isBatch)
        {
            start.ArgumentList.Add("/d");
            start.ArgumentList.Add("/s");
            start.ArgumentList.Add("/c");
            start.ArgumentList.Add("az " + string.Join(" ", arguments.Select(QuoteBatchArgument)));
        }
        else
        {
            foreach (var argument in arguments) start.ArgumentList.Add(argument);
        }
        start.Environment["GH_PROMPT_DISABLED"] = "1";
        start.Environment["AZURE_CORE_ONLY_SHOW_ERRORS"] = "true";
        using var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {executable}.");
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        try { await process.WaitForExitAsync(timeout.Token); }
        catch (OperationCanceledException)
        {
            process.Kill(true);
            throw new TimeoutException($"{executable} did not respond within 60 seconds.");
        }
        var stdout = await output;
        var stderr = await error;
        if (process.ExitCode != 0)
            throw new InvalidOperationException($"{executable} failed: {stderr.Trim()}");
        return stdout.Trim();
    }

    private static string QuoteBatchArgument(string value)
    {
        if (value.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' or ':' or '/')))
            throw new ArgumentException("Invalid CLI argument.");
        return value;
    }
}
