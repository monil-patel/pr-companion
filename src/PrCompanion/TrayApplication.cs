namespace PrCompanion;

internal sealed class TrayApplication : ApplicationContext
{
    private readonly NotifyIcon tray;
    private readonly PopupForm popup;
    private readonly Icon icon;
    private readonly RegisteredWaitHandle showRegistration;

    public TrayApplication(EventWaitHandle showSignal, Point launchPoint)
    {
        icon = LoadIcon();
        popup = new PopupForm { Icon = icon };
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open", null, (_, _) => popup.ShowPopup(Cursor.Position));
        menu.Items.Add("Exit", null, (_, _) => ExitThread());
        tray = new NotifyIcon
        {
            Icon = icon,
            Text = "PR Companion",
            ContextMenuStrip = menu,
            Visible = true
        };
        tray.MouseClick += (_, e) =>
        {
            if (e.Button != MouseButtons.Left) return;
            popup.Toggle();
        };
        popup.ActionCountChanged += count =>
            tray.Text = count > 0 ? $"PR Companion · {count} need attention" : "PR Companion";
        popup.FormClosed += (_, _) => ExitThread();
        popup.ShowPopup(launchPoint);
        var sync = SynchronizationContext.Current!;
        showRegistration = ThreadPool.RegisterWaitForSingleObject(showSignal,
            (_, _) => sync.Post(_ => { if (!popup.IsDisposed) popup.ShowPopup(Cursor.Position); }, null),
            null, Timeout.Infinite, false);
    }

    private static Icon LoadIcon()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("PrCompanion.app.ico")
            ?? throw new InvalidOperationException("The PR Companion icon is missing.");
        using var embedded = new Icon(stream);
        return (Icon)embedded.Clone();
    }

    protected override void ExitThreadCore()
    {
        showRegistration.Unregister(null);
        tray.Visible = false;
        tray.Dispose();
        icon.Dispose();
        popup.Dispose();
        base.ExitThreadCore();
    }
}
