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
    public static void Run(AppInfo app, Action<PopupForm> configure)
    {
        // Keep prod and dev builds as distinct taskbar icons when running side by side.
        _ = SetCurrentProcessExplicitAppUserModelID($"MonilPatel.{app.Id}");
        using var mutex = new Mutex(true, $@"Local\{app.Id}", out var first);
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\{app.Id}.Show");
        if (!first) { showSignal.Set(); return; }
        // Lets dev scripts and a future updater close the app cleanly so WebView2 releases its data folder.
        using var exitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\{app.Id}.Exit");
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
    private PopupForm? popup;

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
        showWait = ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => sync.Post(_ => popup?.ShowPopup(Cursor.Position), null), null, -1, false);
        exitWait = ThreadPool.RegisterWaitForSingleObject(exitSignal, (_, _) => sync.Post(_ => ExitThread(), null), null, -1, true);
        _ = StartAsync(showAt);
        _ = Updater.CheckAsync(app, interactive: false);
    }

    private async Task StartAsync(Point? showAt)
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, app.DataFolder);
            popup = new PopupForm(app);
            popup.ActionCountChanged += count =>
                tray.Text = count > 0 ? $"{app.Name} ({count} need attention)" : app.Name;
            configure(popup);
            popup.FormClosed += (_, _) => ExitThread();
            await popup.InitAsync(env);
            if (showAt != null) popup.ShowPopup(showAt);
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
        refreshTimer.Stop();
        refreshTimer.Dispose();
        showWait.Unregister(null);
        exitWait.Unregister(null);
        tray.Visible = false;
        tray.Dispose();
        popup?.Dispose();
        base.ExitThreadCore();
    }
}
