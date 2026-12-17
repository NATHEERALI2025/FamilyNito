using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class WindowsLauncher
{
    private const string Title = "FamilyNito V8";
    private const string ReadyPrefix = "FamilyNito ";
    private static readonly TimeSpan StartupLimit = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan StopLimit = TimeSpan.FromSeconds(25);
    private const uint EsContinuous = 0x80000000;
    private const uint EsSystemRequired = 0x00000001;
    private static string lastServerError;

    // يمنع ويندوز من الدخول في وضع السكون ما دام FamilyNito يعمل (الشاشة يمكن أن تنطفئ عادي).
    [DllImport("kernel32.dll")]
    private static extern uint SetThreadExecutionState(uint flags);

    internal static int Launch(string command)
    {
        bool stopOnly = command == "--stop";
        bool restart = command == "--restart";
        bool background = command == "--background";

        try
        {
            string directory = AppDomain.CurrentDomain.BaseDirectory;
            string name = InstanceName(directory);
            using (Mutex instance = new Mutex(false, name))
            {
                if (stopOnly || restart) Stop(instance, name + "-Stop");
                if (stopOnly) return 0;
                using (EventWaitHandle stop = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-Stop"))
                using (EventWaitHandle open = new EventWaitHandle(false, EventResetMode.AutoReset, name + "-Open"))
                {
                    if (!Acquire(instance, TimeSpan.Zero))
                    {
                        if (!stop.WaitOne(0))
                        {
                            if (!background) open.Set();
                            return 0;
                        }
                        if (!Acquire(instance, StopLimit)) throw new IOException("FamilyNito ما زال يتوقف. افتحه بعد لحظات.");
                    }
                    try
                    {
                        stop.Reset();
                        open.Reset();
                        SetThreadExecutionState(EsContinuous | EsSystemRequired);
                        // إذا توقفت الخدمة فجأة يُعاد تشغيلها تلقائيًا (حتى 6 مرات كل 10 دقائق).
                        int crashes = 0;
                        DateTime window = DateTime.UtcNow;
                        while (Run(directory, stop, open, background))
                        {
                            if (stop.WaitOne(0)) break;
                            if (DateTime.UtcNow - window > TimeSpan.FromMinutes(10)) { crashes = 0; window = DateTime.UtcNow; }
                            if (++crashes > 6) throw new IOException(lastServerError ?? "توقفت خدمة FamilyNito أكثر من مرة.");
                            if (stop.WaitOne(TimeSpan.FromSeconds(3))) break;
                            background = true;
                        }
                        SetThreadExecutionState(EsContinuous);
                    }
                    finally { instance.ReleaseMutex(); }
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            ShowError("تعذر تشغيل FamilyNito أو إيقافه.\r\n\r\n" + error.Message);
            return 1;
        }
    }

    private static string InstanceName(string directory)
    {
        string data = Environment.GetEnvironmentVariable("FAMILYNITO_DATA");
        if (String.IsNullOrEmpty(data))
            data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FamilyNito");
        if (!Path.IsPathRooted(data)) data = Path.Combine(directory, data);
        string path = Path.GetFullPath(data).TrimEnd(Path.DirectorySeparatorChar).ToUpperInvariant();
        using (SHA256 hash = SHA256.Create())
            return @"Local\FamilyNito-V8-" + Convert.ToBase64String(hash.ComputeHash(Encoding.UTF8.GetBytes(path))).Replace('/', '_');
    }

    private static bool Acquire(Mutex mutex, TimeSpan timeout)
    {
        try { return mutex.WaitOne(timeout); }
        catch (AbandonedMutexException) { return true; }
    }

    private static void Stop(Mutex instance, string stopName)
    {
        EventWaitHandle stop;
        if (!EventWaitHandle.TryOpenExisting(stopName, out stop)) return;
        using (stop)
        {
            stop.Set();
            if (!Acquire(instance, StopLimit)) throw new IOException("لم يستجب FamilyNito لطلب الإيقاف.");
            instance.ReleaseMutex();
        }
    }

    // تُرجع true إذا توقفت الخدمة فجأة (ليعاد تشغيلها)، وfalse عند الإيقاف الطبيعي.
    private static bool Run(string directory, EventWaitHandle stop, EventWaitHandle open, bool background)
    {
        using (ManualResetEvent ready = new ManualResetEvent(false))
        using (ManualResetEvent exited = new ManualResetEvent(false))
        using (Process server = new Process())
        {
            string url = null;
            string lastError = null;
            server.StartInfo = new ProcessStartInfo(Path.Combine(directory, "node.exe"), "\"server.cjs\" --managed")
            {
                WorkingDirectory = directory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            server.EnableRaisingEvents = true;
            server.Exited += (sender, args) => exited.Set();
            server.OutputDataReceived += (sender, args) =>
            {
                if (args.Data == null || !args.Data.StartsWith(ReadyPrefix, StringComparison.Ordinal)) return;
                Uri address;
                if (Uri.TryCreate(args.Data.Substring(ReadyPrefix.Length), UriKind.Absolute, out address)
                    && (address.Scheme == Uri.UriSchemeHttp || address.Scheme == Uri.UriSchemeHttps))
                {
                    url = address.AbsoluteUri;
                    ready.Set();
                }
            };
            server.ErrorDataReceived += (sender, args) =>
            {
                if (!String.IsNullOrWhiteSpace(args.Data)) lastError = args.Data;
            };
            if (!server.Start()) throw new IOException("تعذر بدء خدمة FamilyNito.");
            try
            {
                server.BeginOutputReadLine();
                server.BeginErrorReadLine();
                int startup = WaitHandle.WaitAny(new WaitHandle[] { stop, exited, ready }, StartupLimit);
                if (startup == 0) return false;
                if (startup != 2)
                {
                    if (startup == 1) server.WaitForExit();
                    lastServerError = lastError ?? "لم تستجب خدمة FamilyNito أثناء بدء التشغيل.";
                    return true;
                }
                if (!background)
                {
                    open.Reset();
                    OpenPage(url);
                }
                int action;
                while ((action = WaitHandle.WaitAny(new WaitHandle[] { stop, exited, open })) == 2) OpenPage(url);
                if (action == 1)
                {
                    server.WaitForExit();
                    lastServerError = lastError ?? "توقفت خدمة FamilyNito.";
                    return true;
                }
                return false;
            }
            finally
            {
                server.StandardInput.Close();
                if (!server.WaitForExit(15000))
                {
                    try { server.Kill(); }
                    catch (InvalidOperationException) { if (!server.HasExited) throw; }
                }
                server.WaitForExit();
            }
        }
    }

    private static void OpenPage(string url)
    {
        // واجهة التطبيق: نافذة مستقلة بمحرك WebView2 (Edge) بدون شريط عناوين، وإلا المتصفح الافتراضي.
        foreach (Environment.SpecialFolder root in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles })
        {
            string edge = Path.Combine(Environment.GetFolderPath(root), "Microsoft", "Edge", "Application", "msedge.exe");
            if (!File.Exists(edge)) continue;
            try
            {
                using (Process window = Process.Start(new ProcessStartInfo(edge, "--app=" + url + " --window-size=1400,900") { UseShellExecute = false })) { }
                return;
            }
            catch (Exception) { }
        }
        try
        {
            using (Process browser = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })) { }
        }
        catch (Exception)
        {
            ShowError("افتح صفحة FamilyNito من المتصفح.\r\n\r\n" + url);
        }
    }

    private static void ShowError(string message)
    {
        MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error,
            MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
    }
}
