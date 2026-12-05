using System.ComponentModel;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace PrCompanion;

internal sealed record AppInfo(string Name, string Id, string OpenLabel, Keys Hotkey, string VirtualHost, Assembly Resources, bool IsDev = false)
{
    public string DataFolder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Id, "WebView2");

    public Icon LoadIcon()
    {
        using var stream = Resources.GetManifestResourceStream(IsDev ? "app-dev.ico" : "app.ico");
        return stream is null ? (Icon)SystemIcons.Application.Clone() : new Icon(stream);
    }
}

internal static class CompanionApp
{
    internal const int HResultResourceInUse = unchecked((int)0x800700AA);
    internal const int HResultSharingViolation = unchecked((int)0x80070020);
    internal static readonly TimeSpan[] WebViewRetryDelays =
    [
        TimeSpan.FromMilliseconds(250),
        TimeSpan.FromMilliseconds(500),
        TimeSpan.FromSeconds(1),
        TimeSpan.FromMilliseconds(1500),
        TimeSpan.FromSeconds(2),
        TimeSpan.FromMilliseconds(2500),
        TimeSpan.FromSeconds(3),
    ];

    internal static string ExitSignalName(string appId) => $@"Local\{appId}.Exit";

    internal static bool RequestExit(string appId)
    {
        if (!EventWaitHandle.TryOpenExisting(ExitSignalName(appId), out var exit))
            return false;
        using (exit) exit.Set();
        return true;
    }

    internal static bool IsTransientWebViewLock(Exception ex)
    {
        for (var current = ex; current is not null; current = current.InnerException)
        {
            if (current.HResult is HResultResourceInUse or HResultSharingViolation)
                return true;
        }
        return false;
    }

    internal static async Task<T> RunWithWebViewRetryAsync<T>(
        Func<CancellationToken, Task<T>> operation,
        TimeSpan[]? delays = null,
        Action<int, Exception, TimeSpan>? onRetry = null,
        CancellationToken cancellationToken = default)
    {
        var backoff = delays ?? WebViewRetryDelays;
        for (var attempt = 0; ; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                return await operation(cancellationToken);
            }
            catch (Exception ex) when (attempt < backoff.Length && IsTransientWebViewLock(ex))
            {
                var delay = backoff[attempt];
                onRetry?.Invoke(attempt + 1, ex, delay);
                await Task.Delay(delay, cancellationToken);
            }
        }
    }

    internal static void WaitForWebViewExit(uint? browserProcessId, int timeoutMs = 2000)
    {
        if (browserProcessId is not > 0 || browserProcessId > int.MaxValue) return;
        try
        {
            using var process = Process.GetProcessById((int)browserProcessId.Value);
            if (process.ProcessName.Equals("msedgewebview2", StringComparison.OrdinalIgnoreCase))
                process.WaitForExit(timeoutMs);
        }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        catch (Win32Exception) { }
    }

    public static void Run(AppInfo app, Action<PopupForm> configure)
    {
        // Keep prod and dev builds as distinct taskbar icons when running side by side.
        _ = SetCurrentProcessExplicitAppUserModelID($"MonilPatel.{app.Id}");
        using var mutex = new Mutex(true, $@"Local\{app.Id}", out var first);
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\{app.Id}.Show");
        if (!first) { showSignal.Set(); return; }
        // Lets dev scripts and the updater close the app cleanly so WebView2 releases its data folder.
        using var exitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, ExitSignalName(app.Id));
        ApplicationConfiguration.Initialize();
        var launchPoint = Cursor.Position;
        var background = Environment.GetCommandLineArgs().Contains("--background");
        AppLog.Write("app.start", new { id = app.Id, version = Application.ProductVersion, directory = AppContext.BaseDirectory });
        Application.Run(new TrayContext(app, configure, showSignal, exitSignal, background ? null : launchPoint));
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
}

internal sealed class TrayContext : ApplicationContext
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const int BackgroundRefreshIntervalMs = 5 * 60 * 1000;
    private readonly AppInfo app;
    private readonly Action<PopupForm> configure;
    private readonly NotifyIcon tray;
    private readonly System.Windows.Forms.Timer refreshTimer;
    private readonly RegisteredWaitHandle showWait;
    private readonly RegisteredWaitHandle exitWait;
    private readonly CancellationTokenSource startupCts = new();
    private PopupForm? popup;
    private bool exiting;

    public TrayContext(AppInfo app, Action<PopupForm> configure, EventWaitHandle showSignal, EventWaitHandle exitSignal, Point? showAt)
    {
        this.app = app;
        this.configure = configure;
        if (IsStartupEnabled()) SetStartup(true);
        var startup = new ToolStripMenuItem("Start with Windows") { Checked = IsStartupEnabled(), CheckOnClick = true };
        startup.CheckedChanged += (_, _) => SetStartup(startup.Checked);

        var menu = new ContextMenuStrip();
        menu.Items.Add($"{app.OpenLabel}\tCtrl+Alt+{app.Hotkey}", null, (_, _) => popup?.ShowPopup());
        menu.Items.Add("Refresh", null, (_, _) => popup?.RequestRefresh());
        menu.Items.Add(startup);
        menu.Items.Add("Open log", null, (_, _) => OpenLog());
        menu.Items.Add("Check for updates...", null, async (_, _) => await Updater.CheckAsync(app, interactive: true));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit", null, (_, _) => ExitThread());

        tray = new NotifyIcon { Icon = app.LoadIcon(), Text = app.Name, ContextMenuStrip = menu, Visible = true };
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) popup?.Toggle(); };

        // WinForms timer fires even while the flyout is minimized, avoiding WebView2's occluded JS throttling.
        refreshTimer = new System.Windows.Forms.Timer { Interval = BackgroundRefreshIntervalMs };
        refreshTimer.Tick += (_, _) => popup?.RequestBackgroundRefresh();
        refreshTimer.Start();

        var sync = SynchronizationContext.Current!;
        showWait = ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => sync.Post(_ => { if (!exiting) popup?.ShowPopup(Cursor.Position); }, null), null, -1, false);
        exitWait = ThreadPool.RegisterWaitForSingleObject(exitSignal, (_, _) => sync.Post(_ => ExitThread(), null), null, -1, true);
        _ = StartAsync(showAt);
        Updater.CheckChanged += OnUpdateCheckChanged;
        _ = Updater.CheckAsync(app, interactive: false);
    }

    private void OnUpdateCheckChanged(UpdateCheck? check)
    {
        if (!exiting) popup?.Post(new { type = "updateAvailable", update = check });
    }

    private async Task StartAsync(Point? showAt)
    {
        try
        {
            // Retry briefly if an outgoing instance's WebView2 process is still releasing the User Data Folder lock.
            popup = await CompanionApp.RunWithWebViewRetryAsync(
                async ct =>
                {
                    var env = await CoreWebView2Environment.CreateAsync(null, app.DataFolder);
                    ct.ThrowIfCancellationRequested();
                    var candidate = new PopupForm(app);
                    try
                    {
                        candidate.ActionCountChanged += count =>
                        {
                            if (!exiting) tray.Text = count > 0 ? $"{app.Name} ({count} need attention)" : app.Name;
                        };
                        configure(candidate);
                        await candidate.InitAsync(env);
                        ct.ThrowIfCancellationRequested();
                        return candidate;
                    }
                    catch
                    {
                        candidate.Dispose();
                        throw;
                    }
                },
                onRetry: (attempt, ex, delay) => AppLog.Write("app.webview.retry", new
                {
                    attempt,
                    delayMs = (int)delay.TotalMilliseconds,
                    hresult = $"0x{ex.HResult:X8}",
                    error = ex.Message,
                }),
                cancellationToken: startupCts.Token);

            popup.FormClosed += (_, _) => ExitThread();
            if (showAt != null) popup.ShowPopup(showAt);
        }
        catch (OperationCanceledException) when (exiting)
        {
        }
        catch (WebView2RuntimeNotFoundException)
        {
            AppLog.Write("app.error", new { error = "WebView2 Runtime not found." });
            MessageBox.Show($"{app.Name} needs the Microsoft Edge WebView2 Runtime.\n\nhttps://go.microsoft.com/fwlink/p/?LinkId=2124703", app.Name);
            ExitThread();
        }
        catch (Exception ex)
        {
            AppLog.Write("app.error", new { error = ex.ToString() });
            MessageBox.Show($"{app.Name} couldn't start.\n\n{ex.Message}", app.Name);
            ExitThread();
        }
    }

    private static void OpenLog()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(AppLog.FilePath)!);
        if (!File.Exists(AppLog.FilePath)) AppLog.Write("app.log.created", new { path = AppLog.FilePath });
        Process.Start(new ProcessStartInfo(AppLog.FilePath) { UseShellExecute = true });
    }

    private bool IsStartupEnabled() => Registry.CurrentUser.OpenSubKey(RunKey)?.GetValue(app.Id) != null;

    private void SetStartup(bool on)
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (on) key.SetValue(app.Id, $"\"{Environment.ProcessPath}\" --background");
        else key.DeleteValue(app.Id, false);
    }

    protected override void ExitThreadCore()
    {
        if (exiting) return;
        exiting = true;
        Updater.CheckChanged -= OnUpdateCheckChanged;
        startupCts.Cancel();
        startupCts.Dispose();
        refreshTimer.Stop();
        refreshTimer.Dispose();
        showWait.Unregister(null);
        exitWait.Unregister(null);
        tray.Visible = false;
        tray.Dispose();
        var webViewPid = popup?.WebViewProcessId;
        popup?.Dispose();
        CompanionApp.WaitForWebViewExit(webViewPid);
        base.ExitThreadCore();
    }
}
