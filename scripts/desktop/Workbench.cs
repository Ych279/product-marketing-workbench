using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("产品营销工作台")]
[assembly: System.Reflection.AssemblyProduct("产品营销工作台")]
[assembly: System.Reflection.AssemblyVersion("3.11.0.0")]

internal static class Desktop {
    public static readonly string Install = AppDomain.CurrentDomain.BaseDirectory;
    public static string Profile { get { return TestDir ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ProductMarketingWorkbench"); } }
    static string Last { get { return Path.Combine(Profile, "workspace.txt"); } }
    public const string Title = "产品营销工作台";
    public static string TestDir;
    static string handoff;
    public static bool HandingOff { get { return handoff != null; } }
    public static int Result = 1;
    public static bool Testing { get { return TestDir != null; } }

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread]
    static int Main(string[] args) {
        // Installed shortcuts and MCP clients use copies of this EXE in the
        // workspace's program selector folder. Neither copy needs WebView2.
        var name = Path.GetFileName(System.Reflection.Assembly.GetExecutingAssembly().Location);
        if (name.Equals("MCP.exe", StringComparison.OrdinalIgnoreCase)) return Stable.Run(args, true);
        if (name.Equals("Launcher.exe", StringComparison.OrdinalIgnoreCase)) return Stable.Run(args, false);
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string workspace = null;
        try {
            for (int i = 0; i < args.Length; i += 2) {
                if (i + 1 >= args.Length) return 2;
                string value = args[i + 1];
                if (args[i] == "--self-test" && !Testing) {
                    var directory = Path.GetFullPath(value);
                    if (!Directory.Exists(directory) || !Path.GetFileName(directory).StartsWith(".pmw-smoke-", StringComparison.Ordinal) ||
                        (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0 ||
                        Directory.GetFileSystemEntries(directory).Length != 0) return 2;
                    TestDir = directory;
                } else if (args[i] == "--workspace" && workspace == null) {
                    if (!Path.IsPathRooted(value) || Path.GetPathRoot(value).Length < 3 || value.StartsWith(@"\\?\", StringComparison.Ordinal) ||
                        value.StartsWith(@"\\.\", StringComparison.Ordinal)) return 2;
                    workspace = Path.GetFullPath(value);
                } else if (args[i] == "--handoff" && !HandingOff) {
                    Guid challenge;
                    if (!Guid.TryParseExact(value, "D", out challenge) || challenge == Guid.Empty) return 2;
                    handoff = value;
                } else return 2;
            }
            if (HandingOff && workspace == null) return 2;
        } catch { return 2; }
        bool created;
        using (var mutex = new Mutex(true, @"Local\ProductMarketingWorkbench3" + (Testing ? "-Test" : ""), out created)) {
            if (!created) {
                if (!Testing && !HandingOff) MessageBox.Show("工作台已启动，请从任务栏回到原窗口。", Title);
                return 3;
            }
            try {
                Stable.CheckDesktop(Install);
                Directory.CreateDirectory(Profile);
                bool switchWorkspace = !Testing && !HandingOff && (Control.ModifierKeys & Keys.Shift) != 0;
                if (workspace != null && !switchWorkspace) {
                    if (!Directory.Exists(workspace)) throw new IOException("原工作空间不可用。请检查磁盘和文件夹。");
                } else if (Testing) {
                    workspace = Path.Combine(TestDir,"workspace");
                    Choose("");
                }
                else {
                    workspace = workspace ?? (File.Exists(Last) ? File.ReadAllText(Last).Trim() : "");
                    if (switchWorkspace || !Directory.Exists(workspace)) {
                        workspace = Choose(workspace);
                        if (workspace == null) return 0;
                    }
                }
                OpenWindow(workspace);
            } catch (Exception ex) { Error(ex.Message); }
            return Result;
        }
    }

    // Keep the WebView-dependent form out of the bootstrap JIT method so a
    // missing assembly is reported before the CLR tries to resolve the type.
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void OpenWindow(string workspace) {
        using (var form = new StudioWindow(workspace)) Application.Run(form);
    }

    public static void ConfigureNode(ProcessStartInfo start, string workspace) {
        foreach (var name in new string[] {"NODE_OPTIONS","NODE_PATH","NODE_REPL_EXTERNAL_MODULE","NODE_INSPECT_RESUME_ON_START","NODE_EXTRA_CA_CERTS","ELECTRON_RUN_AS_NODE"})
            start.EnvironmentVariables.Remove(name);
        start.EnvironmentVariables["PMW_DESKTOP_WORKSPACE"] = workspace;
    }

    public static void Error(string message) {
        Result = 1;
        if (Testing) File.AppendAllText(Path.Combine(TestDir,"error.txt"), message + "\r\n");
        else if (!HandingOff) MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    public static void Ready(string workspace) {
        if (!File.Exists(Last) || File.ReadAllText(Last).Trim() != workspace) {
            var temp = Last + "." + Guid.NewGuid().ToString("N");
            File.WriteAllText(temp, workspace);
            if (File.Exists(Last)) File.Replace(temp, Last, null);
            else File.Move(temp, Last);
        }
        if (!HandingOff) return;
        // This is the updater's pipe. Never forward the Node port or session key.
        using (var pipe = Console.OpenStandardOutput()) {
            if (pipe == Stream.Null) throw new IOException("无法连接更新程序。");
            var signal = Encoding.ASCII.GetBytes("READY " + handoff + "\n");
            pipe.Write(signal,0,signal.Length);
            pipe.Flush();
        }
        handoff = null;
    }

    static string Choose(string last) {
        using (var dialog = new Form()) {
            dialog.SuspendLayout();
            dialog.ClientSize = new Size(588, 349);
            dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
            dialog.MaximizeBox = dialog.MinimizeBox = false;
            dialog.Text = Title;
            dialog.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            dialog.BackColor = Color.FromArgb(249,248,245);
            dialog.StartPosition = FormStartPosition.CenterScreen;
            dialog.AutoScaleMode = AutoScaleMode.None;
            dialog.Font = new Font("Microsoft YaHei UI",10);
            var panel = new Panel { BackColor = Color.FromArgb(24,30,40), Bounds = new Rectangle(0,0,588,84) };
            panel.Controls.Add(new Label { Text = "选择个人工作空间", ForeColor = Color.White, Font = new Font(dialog.Font.FontFamily,16,FontStyle.Bold), Bounds = new Rectangle(26,24,358,42) });
            panel.Controls.Add(new Label { Text = "STUDIO   /   03", ForeColor = Color.FromArgb(223,183,108), Bounds = new Rectangle(437,31,147,30) });
            dialog.Controls.Add(panel);
            dialog.Controls.Add(new Label { Text = "首次使用可新建空文件夹。接着使用旧版资料，请先退出旧版，再选择原来存放「工作台.bat」的文件夹。", Bounds = new Rectangle(26,103,539,55) });
            var entry = new TextBox { ReadOnly = true, Text = last, Bounds = new Rectangle(29,170,417,34), BackColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
            var browse = new Button { Text = "选择文件夹", Bounds = new Rectangle(454,166,107,34) };
            var enter = new Button { Text = "进入工作台", FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = panel.BackColor, Enabled = Directory.Exists(last), Bounds = new Rectangle(423,277,138,44) };
            enter.EnabledChanged += (s,e) => enter.BackColor = enter.Enabled ? panel.BackColor : Color.FromArgb(224,224,221);
            if (!enter.Enabled) enter.BackColor = Color.FromArgb(224,224,221);
            enter.FlatAppearance.BorderSize = 0;
            dialog.Controls.AddRange(new Control[] { entry, browse, enter, new Label { Text = "设置、模板、产品和历史保存在这里。请选程序目录以外的位置。\r\n导出目录在工作台内另选。按住 Shift 启动可以切换空间。", ForeColor = Color.FromArgb(83,91,102), Bounds = new Rectangle(26,212,543,58), Font = new Font(dialog.Font.FontFamily,9) } });
            browse.Click += (s,e) => {
                using (var picker = new FolderBrowserDialog()) {
                    picker.Description = "请选择空文件夹、已有工作空间或旧版工作台目录";
                    picker.ShowNewFolderButton = true;
                    if (Directory.Exists(entry.Text)) picker.SelectedPath = entry.Text;
                    if (picker.ShowDialog(dialog) == DialogResult.OK) { entry.Text = picker.SelectedPath; enter.Enabled = true; entry.Select(entry.Text.Length,0); }
                }
            };
            enter.Click += (s,e) => { dialog.DialogResult = DialogResult.OK; };
            dialog.AcceptButton = enter;
            using (var graphics = dialog.CreateGraphics()) {
                float dpi = graphics.DpiX / 96f;
                dialog.ClientSize = new Size((int)Math.Round(588*dpi), (int)Math.Round(349*dpi));
                foreach (Control c in dialog.Controls) c.Scale(new SizeF(dpi,dpi));
            }
            dialog.ResumeLayout(true);
            if (Testing) {
                dialog.ShowInTaskbar = false;
                dialog.Opacity = 0;
                dialog.Shown += (s,e) => {
                    using (var bitmap = new Bitmap(dialog.ClientSize.Width, dialog.ClientSize.Height)) {
                        using (var client = new Panel { Size = dialog.ClientSize, BackColor = dialog.BackColor, Font = dialog.Font }) {
                            while (dialog.Controls.Count > 0) client.Controls.Add(dialog.Controls[0]);
                            client.DrawToBitmap(bitmap,client.ClientRectangle);
                        }
                        bitmap.Save(Path.Combine(TestDir,"start.png"),System.Drawing.Imaging.ImageFormat.Png);
                    }
                    dialog.DialogResult = DialogResult.Cancel;
                };
            }
            return dialog.ShowDialog() == DialogResult.OK ? entry.Text : null;
        }
    }
}

internal sealed class StudioWindow : Form {
    readonly string workspace;
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, Visible = false, AllowExternalDrop = false };
    readonly Label waiting = new Label { Text = "正在打开工作空间…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Microsoft YaHei UI",13) };
    readonly Process node = new Process();
    readonly TaskCompletionSource<string> ready = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
    TaskCompletionSource<bool> stopped;
    string origin, capability;
    bool loaded, closing, allowClose, started;

    public StudioWindow(string path) {
        workspace = path;
        Text = Desktop.Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(820,570);
        Size = new Size(1360,850);
        WindowState = Desktop.Testing ? FormWindowState.Normal : FormWindowState.Maximized;
        if (Desktop.Testing) { ShowInTaskbar = false; Opacity = 0; }
        Controls.Add(view);
        Controls.Add(waiting);
        Shown += async (s,e) => {
            try { await Start(); }
            catch (Exception ex) { Fail(ex.Message); }
        };
    }

    void Fail(string message) {
        if (IsDisposed || allowClose) return;
        allowClose = true;
        Desktop.Error(message + (Desktop.Testing ? "" : "\r\n\r\n按住 Shift 重新启动可以选择其他工作空间。"));
        Close();
    }

    async Task Start() {
        string app = Path.Combine(Desktop.Install,"app");
        var start = new ProcessStartInfo {
            FileName = Path.Combine(Desktop.Install,"runtime","node.exe"),
            Arguments = "core/desktop.mjs" + (Desktop.Testing ? " --no-update-check" : ""),
            WorkingDirectory = app, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        Desktop.ConfigureNode(start, workspace);
        node.StartInfo = start;
        node.OutputDataReceived += (s,e) => {
            string line = e.Data;
            if (line == null) {
                ready.TrySetException(new IOException("本机服务未能启动，请检查桌面包是否已完整解压。"));
                if (started && !closing && !IsDisposed && IsHandleCreated)
                    BeginInvoke(new Action(() => { if (!closing && loaded) Fail("本机服务已退出，请重新启动工作台。"); }));
            } else if (line.StartsWith("READY ")) ready.TrySetResult(line);
            else if (line.StartsWith("ERROR ")) {
                try { ready.TrySetException(new IOException(Encoding.UTF8.GetString(Convert.FromBase64String(line.Substring(6))))); }
                catch { ready.TrySetException(new IOException("本机服务启动失败。")); }
            }
            else if (line == "RESTART" && IsHandleCreated && !IsDisposed) {
                BeginInvoke(new Action(() => { if (loaded && !closing && !allowClose) Close(); }));
            }
            else if (line == "CLOSING" || line == "BUSY") {
                var completion = stopped;
                if (completion != null) completion.TrySetResult(line == "CLOSING");
            }
        };
        node.Start(); started = true;
        node.BeginOutputReadLine(); node.BeginErrorReadLine();
        if (await Task.WhenAny(ready.Task, Task.Delay(30000)) != ready.Task) throw new TimeoutException("打开工作空间超时，请检查目录是否可访问。");
        var parts = (await ready.Task).Split(' ');
        int port;
        if (parts.Length != 3 || !int.TryParse(parts[1], out port) || port < 1 || port > 65535 || parts[2].Length != 64)
            throw new IOException("桌面会话初始化失败。");
        origin = "http://127.0.0.1:" + port;
        capability = parts[2];
        var data = Path.Combine(Desktop.Profile, "WebView2");
        CoreWebView2Environment env;
        try { env = await CoreWebView2Environment.CreateAsync(null, data); }
        catch (WebView2RuntimeNotFoundException) {
            throw new IOException("需要 Microsoft Edge WebView2 运行时。请从微软官网下载并安装 Evergreen 运行时，再打开工作台。");
        }
        await view.EnsureCoreWebView2Async(env);
        var web = view.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false;
        web.Settings.AreBrowserAcceleratorKeysEnabled = false;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.IsWebMessageEnabled = false;
        web.Settings.AreDefaultContextMenusEnabled = false;
        web.Settings.IsStatusBarEnabled = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.Settings.IsGeneralAutofillEnabled = false;
        web.Settings.IsSwipeNavigationEnabled = false;
        web.Settings.IsBuiltInErrorPageEnabled = false;
        web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        web.WebResourceRequested += (s,e) => {
            var url = e.Request.Uri;
            if (Local(url)) e.Request.Headers.SetHeader("X-PMW-Session",capability);
            else if (!url.StartsWith("data:") && !url.StartsWith("blob:" + origin + "/"))
                e.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Length: 0");
        };
        web.NavigationStarting += (s,e) => {
            if (!Local(e.Uri) || new Uri(e.Uri).AbsolutePath != "/") e.Cancel = true;
        };
        web.FrameNavigationStarting += (s,e) => { if (e.Uri != "about:blank" && e.Uri != "about:srcdoc" && !Local(e.Uri)) e.Cancel = true; };
        web.DownloadStarting += (s,e) => { e.Cancel = true; };
        web.NewWindowRequested += (s,e) => {
            e.Handled = true;
            if (!e.IsUserInitiated || !Local(web.Source)) return;
            Uri link;
            if (!Uri.TryCreate(e.Uri,UriKind.Absolute,out link) || link.Scheme != "https" ||
                !link.IsDefaultPort || !string.IsNullOrEmpty(link.UserInfo)) return;
            string host = link.IdnHost;
            if (host != "github.com" && host != "zhihu.com" && !host.EndsWith(".zhihu.com") &&
                !host.EndsWith(".xiaohongshu.com") && !host.EndsWith(".sohu.com")) return;
            try { Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true }); }
            catch { MessageBox.Show("请检查系统默认浏览器设置。", Desktop.Title); }
        };
        web.PermissionRequested += (s,e) => { e.State = CoreWebView2PermissionState.Deny; };
        web.NavigationCompleted += async (s,e) => {
            if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled || allowClose) return;
            if (!e.IsSuccess || !Local(web.Source)) { Fail("工作台界面未能加载。"); return; }
            try {
                for (int i = 0; i < 180; ++i) {
                    if (IsDisposed || allowClose) return;
                    if (await web.ExecuteScriptAsync("Boolean(window.workbenchReady && window.workbenchCanClose && document.querySelector('#desktopWorkspace:not([hidden])'))") == "true") {
                        if (IsDisposed || allowClose || loaded) return;
                        bool handoff = Desktop.HandingOff;
                        waiting.Visible = false; view.Visible = true; view.Focus();
                        Desktop.Ready(workspace);
                        loaded = true;
                        if (Desktop.Testing) {
                            if (handoff) { await Task.Delay(500); Close(); }
                            else await SelfTest(web);
                        }
                        return;
                    }
                    await Task.Delay(150);
                }
                Fail("未能加载个人设置，请检查工作空间中的工作流和模板。");
            } catch (Exception ex) { Fail(ex.Message); }
        };
        web.Navigate(origin + "/");
    }
    bool Local(string url) {
        Uri uri;
        return Uri.TryCreate(url,UriKind.Absolute,out uri) && uri.GetLeftPart(UriPartial.Authority) == origin && uri.UserInfo.Length == 0;
    }

    async Task SelfTest(CoreWebView2 web) {
        for (int i=0; i<100; ++i) {
            if (await web.ExecuteScriptAsync("Boolean(document.querySelector('#previewFrame')?.contentDocument?.querySelector('img')?.naturalWidth)") == "true") {
                if (await web.ExecuteScriptAsync(@"(() => {
                    const button=document.querySelector('#assistOpen');
                    if (!button) return false;
                    button.click();
                    return !document.querySelector('#assistPanel').hidden && document.querySelector('#asTitle').textContent.includes('详情彩页');
                })()") != "true") throw new IOException("工作助手启动失败。");
                for (int j=0; j<40; ++j) {
                    await Task.Delay(150);
                    if (await web.ExecuteScriptAsync("Boolean(document.querySelector('#asCurrent [data-suggest]') && document.querySelector('#asAiState').textContent.includes('未配置'))") == "true") break;
                    if (j == 39) throw new IOException("工作助手未显示模板偏好或模型状态。");
                }
                await Task.Delay(350);
                using (var stream = File.Create(Path.Combine(Desktop.TestDir,"window.png")))
                    await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                await web.ExecuteScriptAsync("document.querySelector('#asClose').click()");
                string guard = await web.ExecuteScriptAsync(@"(() => {
                    const modal=document.querySelector('#newSkuModal'), input=document.querySelector('#newSkuName');
                    const original=window.confirm;
                    let text='';
                    try {
                        modal.hidden=false; input.value='Demo-X'; window.confirm=message=>{text=message;return false};
                        const blocked=window.workbenchCanClose()===false && text.includes('新型号');
                        window.confirm=()=>true;
                        return blocked && window.workbenchCanClose();
                    } finally { modal.hidden=true; input.value=''; window.confirm=original; }
                })()");
                if (guard != "true") throw new IOException("未保存提醒未通过。");
                File.WriteAllText(Path.Combine(Desktop.TestDir,"ready.txt"), "desktop, preview, workspace, assistant, unsaved");
                Close();
                return;
            }
            await Task.Delay(150);
        }
        Fail("桌面预览加载失败。");
    }

    protected override async void OnFormClosing(FormClosingEventArgs e) {
        base.OnFormClosing(e);
        if (allowClose) return;
        if (!loaded) { allowClose = true; return; }
        e.Cancel = true;
        if (closing) return;
        closing = true;
        try {
            var web = view.CoreWebView2;
            if (Local(web.Source) && await web.ExecuteScriptAsync("window.workbenchCanClose ? window.workbenchCanClose() : false") != "true") return;
            if (!node.HasExited) {
                stopped = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                node.StandardInput.WriteLine("CLOSE");
                if (await Task.WhenAny(stopped.Task,Task.Delay(5000)) != stopped.Task || !await stopped.Task) {
                    MessageBox.Show("正在处理资料，请稍后再关闭。", Desktop.Title);
                    return;
                }
            }
            allowClose = true;
            Desktop.Result = 0;
            BeginInvoke(new Action(Close));
        } catch (Exception ex) { Fail(ex.Message); }
        finally { if (!allowClose) closing = false; }
    }
    protected override void OnFormClosed(FormClosedEventArgs e) {
        allowClose = true;
        view.Dispose();
        if (started) {
            try {
                node.StandardInput.Close();
                if (!node.WaitForExit(2500)) node.Kill();
            } catch (InvalidOperationException) {}
        }
        node.Dispose();
        base.OnFormClosed(e);
    }
}
