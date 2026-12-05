using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace PrCompanion;

// Borderless taskbar flyout adapted from Open Calendar Companion.
internal sealed class PopupForm : Form
{
    private const int HotkeyId = 1, WmHotkey = 0x0312, WmSysCommand = 0x0112, ScMinimize = 0xF020, ScRestore = 0xF120;
    private const int PopupWidth = 448, PopupHeight = 728;
    private readonly WebView2 view = new() { Dock = DockStyle.Fill };
    private readonly AppInfo app;
    private readonly string origin;
    private bool ready;
    private bool restoring;
    private FormWindowState lastState;
    private long lastHidden = long.MinValue;
    private Point? lastAnchor;
    private string? lastShownScreen;

    public Func<string, JsonElement, Task>? AppMessage;
    public event Action<int>? ActionCountChanged;
    public bool IsOpen => Visible && WindowState != FormWindowState.Minimized;
    public uint? WebViewProcessId => !IsDisposed && !view.IsDisposed ? view.CoreWebView2?.BrowserProcessId : null;

    public PopupForm(AppInfo app)
    {
        this.app = app;
        origin = $"https://{app.VirtualHost}/";
        ApplyThemeBackground();
        // WebView2 needs its initial color before the browser process starts to avoid a white first frame.
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", BackColor.ToArgb().ToString("X8"));
        Text = app.Name;
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        ShowInTaskbar = true;
        MaximizeBox = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        Icon = app.LoadIcon();
        Controls.Add(view);
        Deactivate += (_, _) => HidePopup();
        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            // Borderless windows need WS_MINIMIZEBOX and WS_SYSMENU for taskbar minimize and restore.
            cp.Style |= 0x00020000 | 0x00080000;
            return cp;
        }
    }

    private bool RecentlyHidden => lastHidden != long.MinValue && Environment.TickCount64 - lastHidden < 300;

    private bool RecentlyHiddenOnSameScreen(Point point) =>
        RecentlyHidden && string.Equals(lastShownScreen, Screen.FromPoint(point).DeviceName, StringComparison.OrdinalIgnoreCase);

    public async Task InitAsync(CoreWebView2Environment env)
    {
        Opacity = 0;
        Location = new Point(-20000, -20000);
        Size = new Size(PopupWidth, PopupHeight);
        Show();
        await view.EnsureCoreWebView2Async(env);
        var cw = view.CoreWebView2;
        cw.AddWebResourceRequestedFilter($"{origin}*", CoreWebView2WebResourceContext.All);
        cw.WebResourceRequested += (_, e) => e.Response = ServeEmbedded(env, app, e.Request.Uri);
        cw.Settings.AreDefaultContextMenusEnabled = false;
        cw.Settings.IsStatusBarEnabled = false;
        cw.Settings.AreDevToolsEnabled = Debugger.IsAttached;
        cw.Settings.IsZoomControlEnabled = false;
        cw.NavigationCompleted += (_, e) =>
            AppLog.Write("webview.navigation", new { e.IsSuccess, status = e.WebErrorStatus.ToString() });
        cw.ProcessFailed += (_, e) =>
            AppLog.Write("webview.process.error", new { kind = e.ProcessFailedKind.ToString() });
        cw.NavigationStarting += (_, e) =>
        {
            if (!e.Uri.StartsWith(origin, StringComparison.OrdinalIgnoreCase))
            {
                e.Cancel = true;
                OpenUrl(e.Uri);
            }
        };
        cw.NewWindowRequested += (_, e) => { e.Handled = true; OpenUrl(e.Uri); };
        cw.WebMessageReceived += OnMessage;
        cw.Navigate(app.IsDev ? $"{origin}index.html?dev=1" : $"{origin}index.html");
        WindowState = FormWindowState.Minimized;
        Opacity = 1;

        var corner = 2;
        DwmSetWindowAttribute(Handle, 33, ref corner, sizeof(int));
        var disableTransitions = 1;
        DwmSetWindowAttribute(Handle, 3, ref disableTransitions, sizeof(int));
        RegisterHotKey(Handle, HotkeyId, 0x0001 | 0x0002 | 0x4000, (uint)app.Hotkey);
        ready = true;
    }

    internal static CoreWebView2WebResourceResponse ServeEmbedded(CoreWebView2Environment env, AppInfo app, string url)
    {
        var path = new Uri(url).AbsolutePath.TrimStart('/');
        var stream = app.Resources.GetManifestResourceStream("wwwroot/" + path);
        if (stream is null) return env.CreateWebResourceResponse(null, 404, "Not Found", "");
        var type = Path.GetExtension(path) switch
        {
            ".html" => "text/html", ".css" => "text/css", ".js" => "text/javascript",
            ".svg" => "image/svg+xml", ".png" => "image/png", _ => "application/octet-stream"
        };
        return env.CreateWebResourceResponse(stream, 200, "OK", $"Content-Type: {type}; charset=utf-8");
    }

    public void Toggle()
    {
        var cursor = Cursor.Position;
        if (IsOpen) HidePopup();
        else if (!RecentlyHiddenOnSameScreen(cursor)) ShowPopup(cursor);
    }

    internal static bool IsTaskbarPoint(Rectangle screenBounds, Rectangle workingArea, Point point) =>
        screenBounds.Contains(point) && !workingArea.Contains(point);

    internal static Rectangle CalculatePopupBounds(Rectangle screenBounds, Rectangle workingArea, int dpi, Point? anchor)
    {
        var scale = (dpi > 0 ? dpi : 96) / 96.0;
        var margin = (int)Math.Round(8 * scale);
        var w = Math.Min((int)Math.Round(PopupWidth * scale), Math.Max(1, workingArea.Width - margin * 2));
        var h = Math.Min((int)Math.Round(PopupHeight * scale), Math.Max(1, workingArea.Height - margin * 2));
        var x = workingArea.Left > screenBounds.Left ? workingArea.Left + margin : workingArea.Right - w - margin;
        var y = workingArea.Top > screenBounds.Top ? workingArea.Top + margin : workingArea.Bottom - h - margin;
        if (anchor is { } p && IsTaskbarPoint(screenBounds, workingArea, p))
        {
            if (workingArea.Width == screenBounds.Width)
                x = Math.Clamp(p.X - w / 2, workingArea.Left + margin, workingArea.Right - w - margin);
            else
                y = Math.Clamp(p.Y - h / 2, workingArea.Top + margin, workingArea.Bottom - h - margin);
        }
        return new Rectangle(x, y, w, h);
    }

    public void ShowPopup(Point? anchor = null)
    {
        ApplyThemeBackground();
        var screen = Screen.FromPoint(anchor ?? Cursor.Position);
        if (anchor is { } pt)
            lastAnchor = IsTaskbarPoint(screen.Bounds, screen.WorkingArea, pt) ? pt : null;
        var effectiveAnchor = lastAnchor is { } saved && IsTaskbarPoint(screen.Bounds, screen.WorkingArea, saved)
            ? saved
            : (Point?)null;
        var targetDpi = GetMonitorDpi(screen);
        var targetBounds = CalculatePopupBounds(screen.Bounds, screen.WorkingArea, targetDpi, effectiveAnchor);

        // DWM cloaking hides intermediate restore and cross-DPI WM_DPICHANGED resizes.
        Cloak(true);
        restoring = true;
        try
        {
            if (!Visible) Show();
            if (WindowState != FormWindowState.Normal) WindowState = FormWindowState.Normal;
            Bounds = targetBounds;
            // Crossing to a different-DPI monitor triggers WM_DPICHANGED inside SetWindowPos, which resizes to Windows' suggested rect.
            if (Bounds != targetBounds) Bounds = targetBounds;
        }
        finally
        {
            restoring = false;
            Cloak(false);
        }
        lastShownScreen = screen.DeviceName;
        Activate();
        view.Focus();
        if (ready) Post(new { type = "shown" });
    }

    public void HidePopup()
    {
        if (!IsOpen) return;
        WindowState = FormWindowState.Minimized;
        lastHidden = Environment.TickCount64;
    }

    public void RequestRefresh()
    {
        if (ready) Post(new { type = "refresh" });
    }

    public void RequestBackgroundRefresh()
    {
        if (ready) Post(new { type = "backgroundRefresh" });
    }

    public void Post(object message)
    {
        if (IsDisposed || view.IsDisposed || view.CoreWebView2 is null) return;
        view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message, SettingsStore.JsonOptions));
    }

    private void ApplyThemeBackground()
    {
        using var theme = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
        var dark = theme?.GetValue("AppsUseLightTheme") is int value && value == 0;
        var surface = dark ? Color.FromArgb(44, 44, 44) : Color.FromArgb(249, 249, 249);
        BackColor = surface;
        view.DefaultBackgroundColor = surface;
    }

    private void Cloak(bool on)
    {
        var v = on ? 1 : 0;
        DwmSetWindowAttribute(Handle, 13, ref v, sizeof(int));
    }

    private async void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(origin, StringComparison.OrdinalIgnoreCase)) return;
        int? id = null;
        string? type = null;
        var elapsed = Stopwatch.StartNew();
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var m = doc.RootElement;
            if (m.TryGetProperty("id", out var idEl) && idEl.TryGetInt32(out var num)) id = num;
            type = m.Text("type");
            switch (type)
            {
                case "clientReady": AppLog.Write("client.ready", new { demo = m.Flag("demo") }); return;
                case "clientError":
                    var err = m.Text("message");
                    AppLog.Write("client.error", new { message = err[..Math.Min(err.Length, 2000)] });
                    return;
                case "open": OpenUrl(m.Text("url")); return;
                case "copy":
                    var text = m.Text("text");
                    if (text.Length > 0) Clipboard.SetText(text);
                    Post(new { type = "data", id });
                    return;
                case "badge": ActionCountChanged?.Invoke(Math.Clamp(m.Number("count"), 0, 9999)); return;
                case "hide": HidePopup(); return;
                default:
                    if (AppMessage is null) throw new InvalidOperationException("Unknown app request.");
                    AppLog.Write("request.start", new { id, type });
                    await AppMessage(type, m.Clone());
                    AppLog.Write("request.complete", new { id, type, elapsedMs = elapsed.ElapsedMilliseconds });
                    return;
            }
        }
        catch (Exception ex)
        {
            AppLog.Write("request.error", new { id, type, elapsedMs = elapsed.ElapsedMilliseconds, error = ex.ToString() });
            Post(new { type = "error", id, message = ex.Message });
        }
    }

    public static void OpenUrl(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            throw new InvalidOperationException("Only HTTPS links can be opened.");
        Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (!restoring && lastState == FormWindowState.Minimized && WindowState == FormWindowState.Normal)
        {
            var pt = Cursor.Position;
            Cloak(true);
            BeginInvoke(() =>
            {
                if (IsDisposed) return;
                if (RecentlyHiddenOnSameScreen(pt))
                {
                    restoring = true;
                    try { WindowState = FormWindowState.Minimized; }
                    finally { restoring = false; Cloak(false); }
                }
                else
                {
                    ShowPopup(pt);
                }
            });
        }
        lastState = WindowState;
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        if (!restoring && IsOpen)
        {
            var screen = Screen.FromHandle(Handle);
            var effectiveAnchor = lastAnchor is { } saved && IsTaskbarPoint(screen.Bounds, screen.WorkingArea, saved)
                ? saved
                : (Point?)null;
            var target = CalculatePopupBounds(screen.Bounds, screen.WorkingArea, e.DeviceDpiNew, effectiveAnchor);
            if (Bounds != target) Bounds = target;
        }
    }

    private void OnDisplaySettingsChanged(object? sender, EventArgs e)
    {
        lastAnchor = null;
        lastShownScreen = null;
    }

    private int GetMonitorDpi(Screen screen)
    {
        var center = new NativePoint
        {
            X = screen.WorkingArea.Left + screen.WorkingArea.Width / 2,
            Y = screen.WorkingArea.Top + screen.WorkingArea.Height / 2
        };
        var monitor = MonitorFromPoint(center, 2);
        if (monitor != IntPtr.Zero && GetDpiForMonitor(monitor, 0, out var dpiX, out _) == 0 && dpiX > 0)
            return (int)dpiX;
        return DeviceDpi > 0 ? DeviceDpi : 96;
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WmHotkey && m.WParam == HotkeyId) { if (IsOpen) HidePopup(); else ShowPopup(); return; }
        if (m.Msg == WmSysCommand)
        {
            var cmd = (int)m.WParam & 0xFFF0;
            if (cmd == ScMinimize) { HidePopup(); return; }
            if (cmd == ScRestore && WindowState == FormWindowState.Minimized)
            {
                // A taskbar click first deactivates the popup, then requests restore.
                var cursor = Cursor.Position;
                if (!RecentlyHiddenOnSameScreen(cursor)) ShowPopup(cursor);
                return;
            }
        }
        base.WndProc(ref m);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
        UnregisterHotKey(Handle, HotkeyId);
        base.OnFormClosed(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
            if (IsHandleCreated) UnregisterHotKey(Handle, HotkeyId);
        }
        base.Dispose(disposing);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { public int X; public int Y; }

    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(NativePoint pt, uint dwFlags);
    [DllImport("shcore.dll")] private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
}
