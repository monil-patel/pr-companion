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
    private readonly WebView2 view = new() { Dock = DockStyle.Fill };
    private readonly AppInfo app;
    private readonly string origin;
    private bool ready;
    private bool restoring;
    private FormWindowState lastState;
    private long lastHidden = long.MinValue;
    private Point? lastAnchor;

    public Func<string, JsonElement, Task>? AppMessage;
    public event Action<int>? ActionCountChanged;
    public bool IsOpen => Visible && WindowState != FormWindowState.Minimized;

    public PopupForm(AppInfo app)
    {
        this.app = app;
        origin = $"https://{app.VirtualHost}/";
        ApplyThemeBackground();
        // WebView2 needs its initial color before the browser process starts to avoid a white first frame.
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", BackColor.ToArgb().ToString("X8"));
        Text = app.Name;
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = true;
        MaximizeBox = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        Icon = app.LoadIcon();
        Controls.Add(view);
        Deactivate += (_, _) => HidePopup();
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

    public async Task InitAsync(CoreWebView2Environment env)
    {
        Opacity = 0;
        Location = new Point(-20000, -20000);
        Size = new Size(380, 640);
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
        cw.Navigate($"{origin}index.html");
        WindowState = FormWindowState.Minimized;
        Opacity = 1;

        var corner = 2;
        DwmSetWindowAttribute(Handle, 33, ref corner, sizeof(int));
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
        if (IsOpen) HidePopup();
        else if (!RecentlyHidden) ShowPopup(Cursor.Position);
    }

    public void ShowPopup(Point? anchor = null)
    {
        ApplyThemeBackground();
        var screen = Screen.FromPoint(anchor ?? lastAnchor ?? Cursor.Position);
        var wa = screen.WorkingArea;
        var scale = DeviceDpi / 96.0;
        var margin = (int)(8 * scale);
        var w = Math.Min((int)(380 * scale), Math.Max(1, wa.Width - margin * 2));
        var h = Math.Min((int)(640 * scale), Math.Max(1, wa.Height - margin * 2));
        var x = wa.Left > screen.Bounds.Left ? wa.Left + margin : wa.Right - w - margin;
        var y = wa.Top > screen.Bounds.Top ? wa.Top + margin : wa.Bottom - h - margin;
        if (anchor is { } pt)
            lastAnchor = screen.Bounds.Contains(pt) && !wa.Contains(pt) ? pt : null;
        if (lastAnchor is { } p && screen.Bounds.Contains(p))
        {
            if (wa.Width == screen.Bounds.Width) x = Math.Clamp(p.X - w / 2, wa.Left + margin, wa.Right - w - margin);
            else y = Math.Clamp(p.Y - h / 2, wa.Top + margin, wa.Bottom - h - margin);
        }

        // DWM cloaking prevents a flash at the old location during restore.
        Cloak(true);
        restoring = true;
        try
        {
            if (!Visible) Show();
            if (WindowState != FormWindowState.Normal) WindowState = FormWindowState.Normal;
            Bounds = new Rectangle(x, y, w, h);
        }
        finally
        {
            restoring = false;
            Cloak(false);
        }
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

    public void Post(object message)
    {
        if (view.CoreWebView2 is not null)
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
            BeginInvoke(() => { if (!IsDisposed) ShowPopup(); });
        lastState = WindowState;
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
                if (!RecentlyHidden) ShowPopup(Cursor.Position);
                return;
            }
        }
        base.WndProc(ref m);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        UnregisterHotKey(Handle, HotkeyId);
        base.OnFormClosed(e);
    }

    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
}
