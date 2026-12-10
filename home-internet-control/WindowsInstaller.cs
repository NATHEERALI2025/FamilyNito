using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("مثبّت مواعيد النت")]
[assembly: AssemblyProduct("مواعيد النت")]
[assembly: AssemblyVersion("1.7.1.0")]

internal static class WindowsInstaller
{
    private const string ResourceName = "HomeInternet.Payload";

    [STAThread]
    private static int Main(string[] arguments)
    {
        bool verify = (arguments.Length == 2 || arguments.Length == 3) && arguments[0] == "--verify";
        bool demo = arguments.Length == 1 && arguments[0] == "--demo";
        if (arguments.Length != 0 && !verify && !demo)
        {
            return 2;
        }

        try
        {
            byte[] payload;
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName))
            using (MemoryStream buffer = new MemoryStream())
            {
                if (resource == null)
                {
                    throw new InvalidDataException("Setup files are missing.");
                }
                resource.CopyTo(buffer);
                payload = buffer.ToArray();
            }

            if (verify)
            {
                VerifyFiles(payload, arguments[1], arguments.Length == 3 ? arguments[2] : null);
                return 0;
            }

            string version;
            using (SHA256 hash = SHA256.Create())
            {
                version = BitConverter.ToString(hash.ComputeHash(payload)).Replace("-", "");
            }
            string root = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "WaqtAlBayt",
                version.Substring(0, 16)
            );

            using (Mutex mutex = new Mutex(false, @"Local\WaqtAlBaytSetup-" + version))
            {
                if (!mutex.WaitOne(TimeSpan.FromSeconds(15)))
                {
                    throw new IOException("Another setup window is preparing the files.");
                }
                try
                {
                    InstallFiles(payload, root);
                }
                finally
                {
                    mutex.ReleaseMutex();
                }
            }

            string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            string script = Path.Combine(root, "setup-windows.ps1");
            string options = "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"";
            if (demo)
            {
                options += " -Demo";
            }
            Process.Start(new ProcessStartInfo(shell, options)
            {
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true
            });
            return 0;
        }
        catch (Exception error)
        {
            if (!verify)
            {
                MessageBox.Show(
                    "تعذر بدء إعداد مواعيد النت.\r\n\r\n" + error.Message,
                    "إعداد مواعيد النت", MessageBoxButtons.OK, MessageBoxIcon.Error,
                    MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign
                );
            }
            return 1;
        }
    }

    private static string SafePath(string root, string entry)
    {
        string directory = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string destination = Path.GetFullPath(Path.Combine(directory, entry));
        if (!destination.StartsWith(directory, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("A setup file has an invalid path.");
        }
        return destination;
    }

    private static void InstallFiles(byte[] payload, string root)
    {
        using (ZipArchive archive = new ZipArchive(new MemoryStream(payload), ZipArchiveMode.Read))
        {
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (String.IsNullOrEmpty(entry.Name))
                {
                    continue;
                }
                string destination = SafePath(root, entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                string staging = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try
                {
                    using (Stream source = entry.Open())
                    using (Stream file = new FileStream(staging, FileMode.CreateNew))
                    {
                        source.CopyTo(file);
                    }
                    if (File.Exists(destination))
                    {
                        File.Replace(staging, destination, null);
                    }
                    else
                    {
                        File.Move(staging, destination);
                    }
                }
                finally
                {
                    if (File.Exists(staging))
                    {
                        File.Delete(staging);
                    }
                }
            }
        }
    }

    private static void VerifyFiles(byte[] payload, string root, string runtime)
    {
        using (ZipArchive archive = new ZipArchive(new MemoryStream(payload), ZipArchiveMode.Read))
        using (SHA256 hash = SHA256.Create())
        {
            const int expectedCount = 14;
            int count = 0;
            bool foundRuntime = false;
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (String.IsNullOrEmpty(entry.Name))
                {
                    continue;
                }
                string name = entry.FullName.Replace('\\', '/');
                bool runtimeFile = name.StartsWith("python/", StringComparison.OrdinalIgnoreCase);
                if (runtimeFile && runtime == null)
                {
                    throw new InvalidDataException("A runtime directory is required for verification.");
                }
                foundRuntime = foundRuntime || name == "python/python.exe";
                string originalPath = runtimeFile ? SafePath(runtime, name.Substring("python/".Length)) : SafePath(root, name);
                using (Stream source = entry.Open())
                using (Stream local = File.OpenRead(originalPath))
                {
                    string embedded = Convert.ToBase64String(hash.ComputeHash(source));
                    string original = Convert.ToBase64String(hash.ComputeHash(local));
                    if (embedded != original)
                    {
                        throw new InvalidDataException("A bundled file differs from its source.");
                    }
                }
                if (!runtimeFile)
                {
                    count++;
                }
            }
            if (count != expectedCount || (runtime != null && !foundRuntime))
            {
                throw new InvalidDataException("Setup file count does not match the release.");
            }
        }
    }
}
