using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace PrCompanion;

internal sealed class PopupForm : Form
{
    private const string Origin = "https://app.prcompanion.local/";
    private const int WmSysCommand = 0x0112, ScMinimize = 0xF020, ScRestore = 0xF120;
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private readonly SettingsStore store = new();
    private readonly AppSettings settings;
    private readonly GitHubProvider github = new();
    private readonly AzureDevOpsProvider ado = new();
    private readonly SemaphoreSlim operationLock = new(1, 1);
    private bool ready;
    private bool restoring;
    private FormWindowState lastState;
    private long lastHidden = long.MinValue;
    private Point? lastAnchor;
    public event Action<int>? ActionCountChanged;
    public bool IsOpen => Visible && WindowState != FormWindowState.Minimized;

    public PopupForm()
    {
        settings = store.Load();
        ApplyThemeBackground();
        // WebView2 needs its initial color before the browser process starts to avoid a white first frame.
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", BackColor.ToArgb().ToString("X8"));
        Text = "PR Companion";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = true;
        MaximizeBox = false;
        StartPosition = FormStartPosition.Manual;
        Size = new Size(380, 640);
        TopMost = true;
        Controls.Add(web);
        Shown += async (_, _) => await InitializeWebViewAsync();
        Deactivate += (_, _) => HidePopup();
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            // Borderless windows need WS_MINIMIZEBOX and WS_SYSMENU for taskbar minimize and restore.
            parameters.Style |= 0x00020000 | 0x00080000;
            return parameters;
        }
    }

    private bool RecentlyHidden => lastHidden != long.MinValue && Environment.TickCount64 - lastHidden < 300;

    public void Toggle()
    {
        if (IsOpen) HidePopup();
        else if (!RecentlyHidden) ShowPopup(Cursor.Position);
    }

    public void ShowPopup(Point? anchor = null)
    {
        ApplyThemeBackground();
        var screen = Screen.FromPoint(anchor ?? lastAnchor ?? Cursor.Position);
        var area = screen.WorkingArea;
        var scale = DeviceDpi / 96.0;
        var margin = (int)(8 * scale);
        var width = Math.Min((int)(380 * scale), Math.Max(1, area.Width - margin * 2));
        var height = Math.Min((int)(640 * scale), Math.Max(1, area.Height - margin * 2));
        var x = area.Left > screen.Bounds.Left ? area.Left + margin : area.Right - width - margin;
        var y = area.Top > screen.Bounds.Top ? area.Top + margin : area.Bottom - height - margin;
        if (anchor is { } point)
            lastAnchor = screen.Bounds.Contains(point) && !area.Contains(point) ? point : null;
        if (lastAnchor is { } taskbarPoint && screen.Bounds.Contains(taskbarPoint))
        {
            if (area.Width == screen.Bounds.Width)
                x = Math.Clamp(taskbarPoint.X - width / 2, area.Left + margin, area.Right - width - margin);
            else
                y = Math.Clamp(taskbarPoint.Y - height / 2, area.Top + margin, area.Bottom - height - margin);
        }

        SetCloaked(true);
        restoring = true;
        try
        {
            if (!Visible) Show();
            if (WindowState != FormWindowState.Normal) WindowState = FormWindowState.Normal;
            Bounds = new Rectangle(x, y, width, height);
        }
        finally
        {
            restoring = false;
            SetCloaked(false);
        }
        Activate();
        web.Focus();
        NotifyShown();
    }

    private void ApplyThemeBackground()
    {
        using var theme = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
        var dark = theme?.GetValue("AppsUseLightTheme") is int value && value == 0;
        var surface = dark ? Color.FromArgb(44, 44, 44) : Color.FromArgb(249, 249, 249);
        BackColor = surface;
        web.DefaultBackgroundColor = surface;
    }

    public void HidePopup()
    {
        if (!IsOpen) return;
        WindowState = FormWindowState.Minimized;
        lastHidden = Environment.TickCount64;
    }

    private void SetCloaked(bool cloaked)
    {
        var value = cloaked ? 1 : 0;
        // DWM cloaking prevents a flash at the old location during restore.
        DwmSetWindowAttribute(Handle, 13, ref value, sizeof(int));
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (!restoring && lastState == FormWindowState.Minimized && WindowState == FormWindowState.Normal)
            BeginInvoke((Action)(() => { if (!IsDisposed) ShowPopup(); }));
        lastState = WindowState;
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == WmSysCommand)
        {
            var command = (int)message.WParam & 0xFFF0;
            if (command == ScMinimize) { HidePopup(); return; }
            if (command == ScRestore && WindowState == FormWindowState.Minimized)
            {
                // A taskbar click first deactivates the popup, then requests restore.
                if (!RecentlyHidden) ShowPopup(Cursor.Position);
                return;
            }
        }
        base.WndProc(ref message);
    }

    private async Task InitializeWebViewAsync()
    {
        if (ready) return;
        try
        {
            var dataPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PrCompanion", "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: dataPath);
            await web.EnsureCoreWebView2Async(environment);
            var cornerPreference = 2;
            DwmSetWindowAttribute(Handle, 33, ref cornerPreference, sizeof(int));
            web.CoreWebView2.SetVirtualHostNameToFolderMapping("app.prcompanion.local", Path.Combine(AppContext.BaseDirectory, "wwwroot"), CoreWebView2HostResourceAccessKind.DenyCors);
            web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            web.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (!e.Uri.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) e.Cancel = true;
            };
            web.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                e.Handled = true;
                try { OpenUrl(e.Uri); }
                catch (Exception ex) { Post(new { type = "error", message = ex.Message }); }
            };
            web.CoreWebView2.WebMessageReceived += async (_, e) => await HandleMessageAsync(e);
            web.CoreWebView2.Navigate(Origin + "index.html");
            ready = true;
        }
        catch (Exception ex)
        {
            MessageBox.Show($"The app could not start WebView2. {ex.Message}", Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    public void NotifyShown()
    {
        if (ready) Post(new { type = "shown" });
    }

    private async Task HandleMessageAsync(CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) return;
        int? id = null;
        var locked = false;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var message = doc.RootElement;
            if (message.TryGetProperty("id", out var messageId) && messageId.TryGetInt32(out var number)) id = number;
            var type = message.Text("type");
            if (type is "load" or "toggleAccount" or "addOrganization" or "removeOrganization")
            {
                await operationLock.WaitAsync();
                locked = true;
            }
            switch (type)
            {
                case "load":
                    var results = await Task.WhenAll(github.LoadAsync(settings), ado.LoadAsync(settings));
                    Post(new
                    {
                        type = "data",
                        id,
                        prs = results.SelectMany(r => r.PullRequests),
                        accounts = results.SelectMany(r => r.Accounts),
                        providers = new { github = results[0].State, ado = results[1].State }
                    });
                    break;
                case "toggleAccount":
                    ToggleAccount(message.Text("accountId"), message.Flag("enabled"));
                    Post(new { type = "ack", id });
                    break;
                case "addOrganization":
                    AddOrganization(message.Text("name"), message.Text("tenant"));
                    Post(new { type = "ack", id });
                    break;
                case "removeOrganization":
                    RemoveOrganization(message.Text("name"));
                    Post(new { type = "ack", id });
                    break;
                case "open":
                    OpenUrl(message.Text("url"));
                    break;
                case "openPullRequestApp":
                    var copied = OpenPullRequestApp(message.Text("app"), message.Text("url"));
                    Post(new { type = "ack", id, copied });
                    break;
                case "copy":
                    Clipboard.SetText(message.Text("text"));
                    Post(new { type = "ack", id });
                    break;
                case "badge":
                    ActionCountChanged?.Invoke(Math.Clamp(message.Number("count"), 0, 9999));
                    break;
                case "hide":
                    HidePopup();
                    break;
                default:
                    throw new InvalidOperationException("Unknown app request.");
            }
        }
        catch (Exception ex)
        {
            Post(new { type = "error", id, message = ex.Message });
        }
        finally
        {
            if (locked) operationLock.Release();
        }
    }

    private void ToggleAccount(string id, bool enabled)
    {
        MutateSettings(() =>
        {
            if (id.StartsWith("github:", StringComparison.OrdinalIgnoreCase))
            {
                settings.DisabledAccounts.RemoveAll(s => s.Equals(id, StringComparison.OrdinalIgnoreCase));
                if (!enabled) settings.DisabledAccounts.Add(id);
            }
            else if (id.StartsWith("ado:", StringComparison.OrdinalIgnoreCase))
            {
                var org = settings.Organizations.Find(o => $"ado:{o.Name}".Equals(id, StringComparison.OrdinalIgnoreCase))
                    ?? throw new InvalidOperationException("Azure DevOps organization was not found.");
                org.Enabled = enabled;
            }
            else throw new InvalidOperationException("Account was not found.");
        });
    }

    private void AddOrganization(string name, string tenant)
    {
        name = name.Trim();
        tenant = tenant.Trim();
        if (!Regex.IsMatch(name, @"^[A-Za-z0-9][A-Za-z0-9-]{0,49}$"))
            throw new InvalidOperationException("Enter a valid Azure DevOps organization name.");
        if (tenant.Length > 0 && !Regex.IsMatch(tenant, @"^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$"))
            throw new InvalidOperationException("Enter a valid Azure tenant ID or domain.");
        if (settings.Organizations.Any(o => o.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
            throw new InvalidOperationException("This organization is already in Settings.");
        MutateSettings(() => settings.Organizations.Add(new AdoOrganization { Name = name, Tenant = tenant.Length > 0 ? tenant : null }));
    }

    private void RemoveOrganization(string name)
    {
        MutateSettings(() =>
        {
            if (settings.Organizations.RemoveAll(o => o.Name.Equals(name, StringComparison.OrdinalIgnoreCase)) == 0)
                throw new InvalidOperationException("Azure DevOps organization was not found.");
        });
    }

    private void MutateSettings(Action change)
    {
        var saved = JsonSerializer.Serialize(settings, SettingsStore.JsonOptions);
        try
        {
            change();
            store.Save(settings);
        }
        catch
        {
            var old = JsonSerializer.Deserialize<AppSettings>(saved, SettingsStore.JsonOptions)!;
            settings.DisabledAccounts = old.DisabledAccounts;
            settings.Organizations = old.Organizations;
            throw;
        }
    }

    private static void OpenUrl(string value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var url) || url.Scheme != Uri.UriSchemeHttps)
            throw new InvalidOperationException("Only HTTPS links can be opened.");
        Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true });
    }

    private static bool OpenPullRequestApp(string app, string value)
    {
        if (app == "vscode" && !HasProtocolHandler("vscode"))
            throw new InvalidOperationException("Install VS Code and its GitHub Pull Requests extension to open this pull request.");
        var launch = PullRequestAppLinks.Create(app, value, HasProtocolHandler("ghapp"));
        if (launch.CopyText is not null) Clipboard.SetText(launch.CopyText);
        Process.Start(new ProcessStartInfo(launch.Link.AbsoluteUri) { UseShellExecute = true });
        return launch.CopyText is not null;
    }

    private static bool HasProtocolHandler(string scheme)
    {
        using var handler = Registry.ClassesRoot.OpenSubKey($@"{scheme}\shell\open\command");
        return handler is not null;
    }

    private void Post(object message) => web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message, SettingsStore.JsonOptions));

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);
}
