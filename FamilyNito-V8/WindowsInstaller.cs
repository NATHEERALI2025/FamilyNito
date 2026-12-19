using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("مثبّت FamilyNito V8")]
[assembly: AssemblyProduct("FamilyNito V8")]
[assembly: AssemblyVersion("8.0.45.0")]

internal static class WindowsInstaller
{
    private const string Payload = "FamilyNito.Payload";
    private const string Launcher = "FamilyNito.exe";
    [STAThread]
    private static int Main(string[] args)
    {

        if (args.Length == 1 && (args[0] == "--start" || args[0] == "--stop" || args[0] == "--restart" || args[0] == "--background"))
            return WindowsLauncher.Launch(args[0]);

        bool installOnly = args.Length == 2 && args[0] == "--install-only";
        if (args.Length != 0 && !installOnly) return 2;

        try
        {
            string root = installOnly ? Path.GetFullPath(args[1]) : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "FamilyNito");
            Assembly assembly = Assembly.GetExecutingAssembly();
            using (Stream payload = assembly.GetManifestResourceStream(Payload))
            {
                if (payload == null) throw new InvalidDataException("ملفات التثبيت غير موجودة.");
                string release;
                using (SHA256 sha = SHA256.Create())
                using (Stream executable = File.OpenRead(assembly.Location))
                {
                    release = "V8-" + BitConverter.ToString(sha.ComputeHash(executable)).Replace("-", "").Substring(0, 16);
                }
                string directory = SafePath(root, release);
                List<string> missingShortcuts = new List<string>();
                Action install = () =>
                {
                    using (Mutex installation = new Mutex(false, @"Local\FamilyNito-V8-Setup"))
                    {
                        bool acquired;
                        try { acquired = installation.WaitOne(TimeSpan.FromSeconds(30)); }
                        catch (AbandonedMutexException) { acquired = true; }
                        if (!acquired) throw new IOException("التثبيت مفتوح في نافذة أخرى.");
                        try
                        {
                            InstallFiles(payload, assembly.Location, root, directory);
                            string programs = installOnly ? SafePath(root, "shortcuts") :
                                Environment.GetFolderPath(Environment.SpecialFolder.Programs, Environment.SpecialFolderOption.DoNotVerify);
                            string desktop = installOnly ? SafePath(root, "desktop") :
                                Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolderOption.DoNotVerify);
                            string startup = installOnly ? SafePath(root, "startup") :
                                Environment.GetFolderPath(Environment.SpecialFolder.Startup, Environment.SpecialFolderOption.DoNotVerify);
                            AddShortcuts(directory, programs, desktop, startup, missingShortcuts);
                        }
                        finally { installation.ReleaseMutex(); }
                    }
                };
                if (installOnly) install(); else ShowProgress(install);
                if (!installOnly)
                {
                    Process.Start(new ProcessStartInfo(Path.Combine(directory, Launcher), "--restart")
                    {
                        WorkingDirectory = directory,
                        UseShellExecute = true
                    });
                    if (missingShortcuts.Count > 0)
                    {
                        MessageBox.Show("اكتمل التثبيت، وتعذّر إنشاء الاختصارات التالية:\r\n\r\n" +
                            String.Join("\r\n", missingShortcuts) +
                            "\r\n\r\nيمكنك تشغيل FamilyNito بإعادة فتح المثبّت.",
                            "FamilyNito V8", MessageBoxButtons.OK, MessageBoxIcon.Information,
                            MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                    }
                }
                else if (missingShortcuts.Count > 0) return 1;
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!installOnly)
            {
                MessageBox.Show("تعذر بدء تثبيت FamilyNito V8.\r\n\r\n" + error.Message,
                    "FamilyNito V8", MessageBoxButtons.OK, MessageBoxIcon.Error,
                    MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            }
            return 1;
        }
    }

    private static void ShowProgress(Action work)
    {
        Exception failure = null;
        bool done = false;
        Application.EnableVisualStyles();
        using (Form window = new Form())
        {
            window.Text = "تثبيت فاميلي نيتو";
            window.FormBorderStyle = FormBorderStyle.FixedDialog;
            window.MaximizeBox = false;
            window.MinimizeBox = false;
            window.StartPosition = FormStartPosition.CenterScreen;
            window.RightToLeft = RightToLeft.Yes;
            window.RightToLeftLayout = true;
            window.BackColor = Color.White;
            window.ClientSize = new Size(600, 360);
            try { window.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); }
            catch (Exception) { }

            using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream("FamilyNito.Banner"))
            {
                if (source != null)
                {
                    MemoryStream copy = new MemoryStream();
                    source.CopyTo(copy);
                    PictureBox banner = new PictureBox();
                    banner.Image = Image.FromStream(copy);
                    banner.SizeMode = PictureBoxSizeMode.Zoom;
                    banner.SetBounds(0, 0, 600, 280);
                    window.Controls.Add(banner);
                }
            }
            Label status = new Label();
            status.Text = "جارٍ تثبيت فاميلي نيتو… لحظات";
            status.TextAlign = ContentAlignment.MiddleCenter;
            status.Font = new Font("Segoe UI", 11f);
            status.SetBounds(20, 288, 560, 28);
            window.Controls.Add(status);
            ProgressBar bar = new ProgressBar();
            bar.Style = ProgressBarStyle.Marquee;
            bar.MarqueeAnimationSpeed = 30;
            bar.SetBounds(40, 322, 520, 16);
            window.Controls.Add(bar);

            window.FormClosing += (sender, args) => { if (!done) args.Cancel = true; };
            window.Shown += (sender, args) =>
            {
                Thread worker = new Thread(() =>
                {
                    try { work(); }
                    catch (Exception error) { failure = error; }
                    done = true;
                    try { window.BeginInvoke((Action)window.Close); }
                    catch (InvalidOperationException) { }
                });
                worker.IsBackground = true;
                worker.Start();
            };
            Application.Run(window);
        }
        if (failure != null) throw failure;
    }

    private static string SafePath(string root, string name)
    {
        string prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string result = Path.GetFullPath(Path.Combine(prefix, name));
        if (!result.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || result.Length == prefix.Length)
            throw new InvalidDataException("مسار ملف التثبيت غير صالح.");
        return result;
    }

    private static void InstallFiles(Stream payload, string executable, string root, string directory)
    {
        using (ZipArchive archive = new ZipArchive(payload, ZipArchiveMode.Read, true))
        {
            if (Directory.Exists(directory))
            {
                FileInfo launcher = new FileInfo(SafePath(directory, Launcher));
                if (!launcher.Exists || launcher.Length != new FileInfo(executable).Length)
                    throw new IOException("ملف تشغيل FamilyNito غير متوفر.");
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (String.IsNullOrEmpty(entry.Name)) continue;
                    FileInfo installed = new FileInfo(SafePath(directory, entry.FullName));
                    if (!installed.Exists || installed.Length != entry.Length)
                        throw new IOException("ملفات التثبيت الحالي ناقصة. أعد المحاولة بعد إغلاق النسخة القديمة.");
                }
                return;
            }

            string staging = SafePath(root, "setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(staging);
            try
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (String.IsNullOrEmpty(entry.Name)) continue;
                    string destination = SafePath(staging, entry.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    using (Stream input = entry.Open())
                    using (FileStream output = new FileStream(destination, FileMode.CreateNew)) input.CopyTo(output);
                }
                ZipArchiveEntry slimList = archive.GetEntry("slim-base.txt");
                if (slimList != null) CopySlimBase(slimList, root, directory, staging);
                File.Copy(executable, SafePath(staging, Launcher));
                Directory.Move(staging, directory);
            }
            finally { if (Directory.Exists(staging)) Directory.Delete(staging, true); }
        }
    }

    // Light update: the heavy, rarely-changing files (Node.js, router tools) are not inside this installer.
    // They are copied from an earlier complete installation and checked against the SHA-256 recorded at build time.
    private static void CopySlimBase(ZipArchiveEntry list, string root, string newDirectory, string staging)
    {
        List<string[]> wanted = new List<string[]>();
        using (StreamReader reader = new StreamReader(list.Open(), Encoding.UTF8))
        {
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                string[] parts = line.Split('|');
                if (parts.Length != 2 || parts[1].Length != 64) throw new InvalidDataException("قائمة الملفات الأساسية غير صالحة.");
                wanted.Add(parts);
            }
        }
        string newFull = Path.GetFullPath(newDirectory).TrimEnd(Path.DirectorySeparatorChar);
        DirectoryInfo[] candidates = new DirectoryInfo(Path.GetFullPath(root)).GetDirectories("V8-*");
        Array.Sort(candidates, (a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
        foreach (DirectoryInfo candidate in candidates)
        {
            if (String.Equals(candidate.FullName.TrimEnd(Path.DirectorySeparatorChar), newFull, StringComparison.OrdinalIgnoreCase)) continue;
            if (CopyBaseFrom(candidate.FullName, wanted, staging)) return;
        }
        throw new IOException("هذا تحديث خفيف ويحتاج نسخة كاملة سابقة من فاميلي نيتو. ثبّت المثبّت الكامل (FamilyNito-V8-Setup) أولًا.");
    }

    private static bool CopyBaseFrom(string source, List<string[]> wanted, string staging)
    {
        foreach (string[] item in wanted)
            if (!File.Exists(SafePath(source, item[0]))) return false;
        foreach (string[] item in wanted)
        {
            string destination = SafePath(staging, item[0]);
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            File.Copy(SafePath(source, item[0]), destination, true);
            using (SHA256 sha = SHA256.Create())
            using (Stream copied = File.OpenRead(destination))
            {
                string actual = BitConverter.ToString(sha.ComputeHash(copied)).Replace("-", "");
                if (!String.Equals(actual, item[1], StringComparison.OrdinalIgnoreCase)) return false;
            }
        }
        return true;
    }

    private static void AddShortcuts(string directory, string programs, string desktop, string startup, List<string> missing)
    {
        CreateShortcut(startup, directory, "FamilyNito V8", Launcher, "تشغيل محرّك FamilyNito في الخلفية مع ويندوز", missing, "--background", "بدء التشغيل");
        CreateShortcut(programs, directory, "FamilyNito V8", Launcher, "فتح صفحة FamilyNito V8", missing, "--start", "قائمة ابدأ");
        CreateShortcut(desktop, directory, "FamilyNito V8", Launcher, "فتح صفحة FamilyNito V8", missing, "--start", "سطح المكتب");
        CreateShortcut(programs, directory, "FamilyNito V8 - إيقاف الخدمة", Launcher, "إيقاف تشغيل FamilyNito في الخلفية", missing, "--stop");
        CreateShortcut(programs, directory, "FamilyNito V8 - إعداد ربط الجوال", "Enable-PhoneAccess.cmd", "إعداد الوصول الخاص من الجوال", missing);
        CreateShortcut(programs, directory, "FamilyNito V8 - إعداد ربط الجوال داخل البيت", "Enable-HomePhoneAccess.cmd", "ربط الجوال بواي فاي البيت", missing);
        CreateShortcut(programs, directory, "FamilyNito V8 - تثبيت تحديث موقّع", "Apply-Signed-Update.cmd", "التحقق من ملف تحديث FamilyNito وتثبيته", missing);
    }

    private static void CreateShortcut(string folder, string directory, string name, string target, string description,
        List<string> missing, string arguments = "", string location = null)
    {
        try
        {
            Directory.CreateDirectory(folder);
            string targetPath = SafePath(directory, target);
            if (!File.Exists(targetPath)) throw new FileNotFoundException(targetPath);
            string shortcutPath = SafePath(folder, name + ".lnk");
            object link = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"), true));
            try
            {
                IShellLinkW shortcut = (IShellLinkW)link;
                shortcut.SetPath(targetPath);
                shortcut.SetArguments(arguments);
                shortcut.SetWorkingDirectory(directory);
                shortcut.SetDescription(description);
                ((IPersistFile)link).Save(shortcutPath, true);
                if (!File.Exists(shortcutPath)) throw new FileNotFoundException(shortcutPath);
            }
            finally { Marshal.FinalReleaseComObject(link); }
        }
        catch (Exception error)
        {
            if (!(error is IOException || error is UnauthorizedAccessException || error is COMException ||
                error is System.Security.SecurityException || error is ArgumentException || error is InvalidCastException)) throw;
            missing.Add(location == null ? name : name + " (" + location + ")");
        }
    }

    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        // Keep the methods in the order defined by shobjidl_core.h.
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int capacity, IntPtr findData, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder description, int capacity);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string description);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder directory, int capacity);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string directory);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder arguments, int capacity);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
        void GetHotkey(out short hotkey);
        void SetHotkey(short hotkey);
        void GetShowCmd(out int command);
        void SetShowCmd(int command);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int capacity, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }
}
