namespace PrCompanion;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        var launchPoint = Cursor.Position;
        ApplicationConfiguration.Initialize();
        using var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\PrCompanion.Show");
        using var mutex = new Mutex(true, "Local\\PrCompanion", out var created);
        if (!created)
        {
            showSignal.Set();
            return;
        }
        try
        {
            using var app = new TrayApplication(showSignal, launchPoint);
            Application.Run(app);
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "PR Companion", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
