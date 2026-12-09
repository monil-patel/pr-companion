using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace PrCompanion;

internal sealed class SettingsStore
{
    internal static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        WriteIndented = true
    };

    private readonly string path;
    private readonly string mutexName;

    public SettingsStore(string? path = null)
    {
        this.path = Path.GetFullPath(path ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PrCompanion", "settings.json"));
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(this.path.ToUpperInvariant())));
        mutexName = $@"Local\PrCompanion.Settings.{hash[..16]}";
    }

    public AppSettings Load() => WithLock(LoadUnlocked);

    public void Save(AppSettings settings) => WithLock(() => SaveUnlocked(settings));

    public AppSettings Mutate(Action<AppSettings> change) => WithLock(() =>
    {
        var latest = LoadUnlocked();
        change(latest);
        SaveUnlocked(latest);
        return latest;
    });

    internal static AppSettings Clone(AppSettings settings) =>
        JsonSerializer.Deserialize<AppSettings>(JsonSerializer.Serialize(settings, JsonOptions), JsonOptions)
            ?? new AppSettings();

    private AppSettings LoadUnlocked()
    {
        if (!File.Exists(path)) return new AppSettings();
        var loaded = JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(path), JsonOptions)
            ?? throw new InvalidDataException("Settings file is empty.");
        loaded.DisabledAccounts ??= [];
        loaded.Organizations ??= [];
        loaded.HiddenRules ??= [];
        return loaded;
    }

    private void SaveUnlocked(AppSettings settings)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = $"{path}.{Environment.ProcessId}.{Guid.NewGuid():N}.tmp";
        try
        {
            File.WriteAllText(temporary, JsonSerializer.Serialize(settings, JsonOptions));
            File.Move(temporary, path, overwrite: true);
        }
        catch
        {
            try { if (File.Exists(temporary)) File.Delete(temporary); } catch { }
            throw;
        }
    }

    private T WithLock<T>(Func<T> action)
    {
        using var mutex = new Mutex(false, mutexName);
        var acquired = false;
        try
        {
            try
            {
                acquired = mutex.WaitOne(TimeSpan.FromSeconds(10));
            }
            catch (AbandonedMutexException)
            {
                acquired = true;
            }
            if (!acquired)
                throw new TimeoutException("Timed out waiting to access settings.json.");
            return action();
        }
        finally
        {
            if (acquired) mutex.ReleaseMutex();
        }
    }

    private void WithLock(Action action) => WithLock(() => { action(); return 0; });
}
