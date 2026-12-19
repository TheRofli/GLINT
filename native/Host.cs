// Generated constants Paths.Python and Paths.Origin come from register.ps1.
using System;
using System.IO;
using System.Diagnostics;
class PanelHost {
    static int Main(string[] args) {
        if (args.Length < 1 || args[0] != Paths.Origin) return 2;
        string folder = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(folder, "bridge.py");
        var si = new ProcessStartInfo(Paths.Python, "-I -B -u \"" + script + "\"") {
            UseShellExecute = false, CreateNoWindow = true,
            WorkingDirectory = folder, RedirectStandardError = true
        };
        // Pass the browser's binary stdin/stdout pipes through unchanged.
        using (var child = Process.Start(si)) {
            child.BeginErrorReadLine();
            child.WaitForExit();
            return child.ExitCode;
        }
    }
}
