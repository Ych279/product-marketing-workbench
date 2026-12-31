using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// Launcher.exe and MCP.exe are copies of the desktop host. Only
// the selector under LocalAppData may choose a slot. Nothing in the personal
// workspace is used as a program, a repair source or a selector.
internal static class Stable {
    static readonly string[] Required = {
        "工作台.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
        "WebView2Loader.dll", "runtime/node.exe", "app/core/desktop.mjs", "app/core/mcp/server.mjs"
    };
    static readonly string[] McpRequired = { "工作台.exe", "runtime/node.exe", "app/core/mcp/server.mjs" };
    const string Help = "请重新运行工作台安装程序修复，原有资料可保留。";
    static readonly StringComparison IgnoreCase = StringComparison.OrdinalIgnoreCase;

    static string Digest(Stream stream) {
        using (var sha = new SHA256CryptoServiceProvider()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoNative {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle file, out FileInfoNative info);

    static FileStream Open(string path) {
        var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        FileInfoNative info;
        if (GetFileInformationByHandle(stream.SafeFileHandle, out info) && info.Links == 1) return stream;
        stream.Dispose();
        throw new IOException("程序文件包含链接，已停止。");
    }

    // Names are constants or checked slot names. A missing leaf is repairable,
    // but junctions and a path component with the wrong type are never followed.
    static bool Exists(string path, bool directory) {
        FileAttributes attrs;
        try { attrs = File.GetAttributes(path); }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
        if ((attrs & FileAttributes.ReparsePoint) != 0 || ((attrs & FileAttributes.Directory) != 0) != directory)
            throw new IOException("程序路径包含链接或类型冲突，已停止。");
        return true;
    }

    static string FilePath(string folder, string name, bool create) {
        var parts = name.Split('/');
        for (int i = 0; i < parts.Length - 1; ++i) {
            folder = Path.Combine(folder, parts[i]);
            if (!Exists(folder, true) && create) {
                Directory.CreateDirectory(folder);
                if (!Exists(folder, true)) throw new IOException();
            }
        }
        var file = Path.Combine(folder, parts[parts.Length - 1]);
        Exists(file, false);
        return file;
    }

    public static void CheckDesktop(string folder) {
        foreach (var name in Required) {
            var file = FilePath(folder, name, false);
            if (!File.Exists(file) || new FileInfo(file).Length == 0)
                throw new IOException("工作台缺少 " + name + "。\r\n请从桌面快捷方式启动修复，或重新运行安装程序。使用 ZIP 版请完整解压到新目录。");
        }
        foreach (var assembly in Assembly.GetExecutingAssembly().GetReferencedAssemblies()) {
            if (!assembly.Name.StartsWith("Microsoft.Web.WebView2.", StringComparison.Ordinal)) continue;
            var file = assembly.Name + ".dll";
            try {
                if (AssemblyName.GetAssemblyName(Path.Combine(folder, file)).FullName == assembly.FullName) continue;
            } catch {}
            throw new IOException("工作台组件损坏或版本不匹配 " + file + "。\r\n" + Help);
        }
    }

    static Dictionary<string,object> ReadJson(string folder, string name) {
        using (var stream = Open(FilePath(folder, name, false))) {
            if (stream.Length > 16384) throw new IOException();
            using (var reader = new StreamReader(stream, Encoding.UTF8))
                return new JavaScriptSerializer { RecursionLimit = 5 }.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
        }
    }

    static bool IsHash(string value) {
        return value != null && Regex.IsMatch(value, @"\A[0-9a-f]{64}\z");
    }

    static void CheckAndRepair(string folder, string version, Dictionary<string,object> manifest, bool mcp, bool test) {
        var hashes = (Dictionary<string,object>)manifest["files"];
        var broken = new List<string>();
        if ((string)manifest["version"] != version || !IsHash((string)manifest["sha256"])) throw new IOException();
        foreach (var name in mcp ? McpRequired : Required) {
            var expected = (string)hashes[name];
            if (!IsHash(expected)) throw new IOException();
            var file = FilePath(folder,name,false);
            if (File.Exists(file)) {
                using (var input = Open(file)) if (Digest(input) == expected) continue;
            }
            broken.Add(name);
        }
        if (broken.Count == 0) return;
        if (mcp) throw new IOException("请先打开桌面快捷方式修复程序。");
        if (!test && MessageBox.Show("以下程序文件缺失或损坏\r\n\r\n" + string.Join("\r\n", broken) +
            "\r\n\r\n现在使用本机安装包修复并打开工作台吗？个人资料会保留。", Desktop.Title,
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) throw new OperationCanceledException();

        // Use the immutable release archive and a fixed file list. Never use
        // archive names as paths or update an original file in place.
        using (var source = Open(FilePath(folder, "repair.zip",false))) {
            if (Digest(source) != (string)manifest["sha256"]) throw new IOException();
            source.Position = 0;
            using (var archive = new ZipArchive(source, ZipArchiveMode.Read, true, Encoding.UTF8)) {
                foreach (var name in broken) {
                    // Windows PowerShell's .NET Framework ZIP writer uses
                    // backslashes, while other writers use forward slashes.
                    var relative = "product-marketing-workbench-" + version + "-desktop-win-x64/" + name;
                    var entry = archive.GetEntry(relative) ?? archive.GetEntry(relative.Replace('/', '\\'));
                    if (entry == null || entry.Length <= 0 || entry.Length > 256L*1024*1024) throw new IOException();
                    var target = FilePath(folder,name,true);
                    var temp = target + "." + Guid.NewGuid().ToString("N");
                    var output = new FileStream(temp,FileMode.CreateNew,FileAccess.Write);
                    try {
                        using (output)
                        using (var bytes = entry.Open()) bytes.CopyTo(output);
                        using (var check = Open(temp)) if (Digest(check) != (string)hashes[name]) throw new IOException();
                        if (Exists(target,false)) File.Replace(temp,target,null);
                        else File.Move(temp,target);
                    } finally { if (File.Exists(temp)) File.Delete(temp); }
                }
            }
        }
    }

    static string Resolve(string workspace, bool mcp, bool test) {
        var profile = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if (String.IsNullOrWhiteSpace(profile)) profile = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (String.IsNullOrWhiteSpace(profile) || !Path.IsPathRooted(profile)) throw new IOException();
        string id;
        using (var path = new MemoryStream(Encoding.UTF8.GetBytes(workspace.ToLowerInvariant()))) id = Digest(path).Substring(0,24);
        var home = Path.Combine(Path.GetFullPath(profile),"ProductMarketingWorkbench","apps",id);
        if (!home.Equals(Desktop.Install.TrimEnd('\\'),IgnoreCase) ||
            home.StartsWith(workspace + "\\",IgnoreCase) || workspace.Equals(home,IgnoreCase) ||
            workspace.StartsWith(home + "\\",IgnoreCase)) throw new IOException();
        for (var parent = new DirectoryInfo(home); parent != null; parent = parent.Parent)
            if (!Exists(parent.FullName,true)) throw new IOException();
        var pointer = ReadJson(home,"current.json");
        var version = (string)pointer["version"];
        var slot = (string)pointer["slot"];
        if (!Regex.IsMatch(slot, @"\Av[0-9]+\.[0-9]+\.[0-9]+-[a-zA-Z0-9]{6}\z") ||
            !slot.StartsWith("v" + version + "-", StringComparison.Ordinal)) throw new IOException();
        var folder = Path.Combine(home,slot);
        if (!Exists(folder,true)) throw new IOException();
        if (new Version(version) >= new Version(3,5,0))
            CheckAndRepair(folder,version,ReadJson(folder,"repair.json"),mcp,test);
        foreach (var name in mcp ? McpRequired : Required) if (!File.Exists(FilePath(folder,name,false))) throw new IOException();
        if (AssemblyName.GetAssemblyName(Path.Combine(folder,"工作台.exe")).Version.ToString() != version + ".0") throw new IOException();
        return folder;
    }

    static void Relay(Stream input, Stream output) {
        byte[] buffer = new byte[16384];
        for (;;) {
            int count = input.Read(buffer, 0, buffer.Length);
            if (count == 0) return;
            output.Write(buffer,0,count);
            output.Flush();
        }
    }

    // Preserve raw UTF-8 and framing in both directions. A blocked stdin reader
    // must not stop the wrapper from exiting if the server has already stopped.
    static int RunMcp(string folder, string workspace, string scope) {
        var arguments = "core/mcp/server.mjs";
        if (scope != null) {
            // An old slot can ignore --scope and return the full tool set.
            // Only relay a restricted request to the host's matching install.
            using (var host = Open(Assembly.GetExecutingAssembly().Location))
            using (var selected = Open(FilePath(folder,"工作台.exe",false)))
                if (Digest(host) != Digest(selected)) throw new IOException();
            arguments += " --scope " + scope;
        }
        var options = new ProcessStartInfo {
            FileName = Path.Combine(folder,"runtime","node.exe"), Arguments = arguments,
            WorkingDirectory = Path.Combine(folder,"app"), UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        Desktop.ConfigureNode(options,workspace);
        using (var child = Process.Start(options)) {
            var writer = child.StandardInput.BaseStream;
            var input = new Thread(() => {
                try { Relay(Console.OpenStandardInput(),writer); } catch (IOException) {} catch (ObjectDisposedException) {}
                finally { try { writer.Close(); } catch {} }
            }) { IsBackground = true };
            input.Start();
            child.BeginErrorReadLine();
            try {
                Relay(child.StandardOutput.BaseStream,Console.OpenStandardOutput());
                child.WaitForExit();
                return child.ExitCode;
            } finally {
                if (!child.HasExited) try { child.Kill(); } catch {}
            }
        }
    }

    public static int Run(string[] args,bool mcp) {
        bool test = !mcp && args.Length == 4 && args[2] == "--self-test";
        try {
            string scope = null;
            if (mcp && args.Length == 4 && args[2] == "--scope") {
                scope = args[3];
                if (scope != "design" && scope != "flyer" && scope != "ecommerce") return 2;
            } else if (!test && args.Length != 2) return 2;
            if (args[0] != "--workspace") return 2;
            var raw = args[1];
            if (!Path.IsPathRooted(raw) || Path.GetPathRoot(raw).Length < 3 ||
                raw.StartsWith(@"\\?\",StringComparison.Ordinal) || raw.StartsWith(@"\\.\",StringComparison.Ordinal)) return 2;
            var workspace = Path.GetFullPath(raw).TrimEnd('\\');
            if (workspace.Length < 3 || !Exists(workspace,true)) throw new IOException();
            if (test) {
                // Consent-free tests are confined to a new, isolated profile.
                var dir = new DirectoryInfo(args[3]);
                if (!dir.Name.StartsWith(".pmw-smoke-",StringComparison.Ordinal) || !Exists(dir.FullName,true) ||
                    dir.GetFileSystemInfos().Length != 0 || !workspace.StartsWith(dir.Parent.FullName + "\\",IgnoreCase) ||
                    !Desktop.Install.StartsWith(dir.Parent.FullName + "\\",IgnoreCase) ||
                    Desktop.Install.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) + "\\",IgnoreCase)) return 2;
            }
            var folder = Resolve(workspace,mcp,test);
            if (test) return 0;
            if (mcp) return RunMcp(folder,workspace,scope);
            // Release Launcher.exe as soon as Windows creates the desktop
            // process. The WebView can initialize at its own pace afterward.
            using (Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(folder,"工作台.exe"), WorkingDirectory = folder,
                Arguments = "--workspace \"" + workspace + "\"", UseShellExecute = false
            })) return 0;
        } catch (OperationCanceledException) { return 0; }
        catch {
            const string message = "无法打开工作台。请检查原工作空间是否可用。\r\n" + Help;
            if (mcp) {
                var bytes = Encoding.UTF8.GetBytes("工作台 MCP 无法启动。请检查工作空间，并从桌面快捷方式启动修复。\r\n");
                try { Console.OpenStandardError().Write(bytes,0,bytes.Length); } catch (IOException) {}
            }
            else if (!test) MessageBox.Show(message,Desktop.Title,MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }
    }
}
