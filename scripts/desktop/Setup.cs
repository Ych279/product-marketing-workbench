using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Drawing;
using System.Text;
using Microsoft.Win32;

[assembly: AssemblyTitle("产品营销工作台安装与维护")]
[assembly: AssemblyProduct("产品营销工作台")]
[assembly: AssemblyVersion(Build.Version + ".0")]

internal sealed class Setup : Form {
    const string TitleText = "产品营销工作台";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Profile = Path.Combine(Local,"ProductMarketingWorkbench");
    static readonly Encoding Utf8 = new UTF8Encoding(false);
    static readonly Color Ink = Color.FromArgb(24,32,46), Gold = Color.FromArgb(235,202,141);
    static string Test;
    static int Result = 1;
    string stage, workspace;
    TextBox entry;
    Label hint;
    Button install, export, import, remove, browse;
    ProgressBar progress;
    bool busy;

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [STAThread] static int Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (args.Length != 0) {
            if (args.Length!=2 || args[0]!="--self-test") return 2;
            string dir = Path.GetFullPath(args[1]);
            if (!Directory.Exists(dir) || !Path.GetFileName(dir).StartsWith(".pmw-setup-",StringComparison.Ordinal)
                || Directory.GetFileSystemEntries(dir).Length!=0 || (File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0) return 2;
            Test = dir;
        }
        try {
            var release = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release",0);
            if (Convert.ToInt32(release)<528040) throw new IOException("需要 Microsoft .NET Framework 4.8 或更高版本。请通过 Windows 更新安装后重试。");
            bool first;
            using (var guard = new Mutex(true,@"Local\PMWSetup35" + (Test==null?"":"Test"),out first)) {
                if (!first) throw new IOException("另一个安装窗口已打开，请先关闭。");
                using (var form = new Setup()) Application.Run(form);
            }
        } catch(Exception e) { Fail(e.Message); }
        return Result;
    }

    static void Fail(string text) {
        Result=1;
        if (Test!=null) File.WriteAllText(Path.Combine(Test,"error.txt"),text,Utf8);
        else MessageBox.Show(text,TitleText,MessageBoxButtons.OK,MessageBoxIcon.Warning);
    }
    static bool HasWebView() {
        const string key = @"\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        foreach (var root in new[]{@"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node",@"HKEY_CURRENT_USER\Software"}) {
            var value = Registry.GetValue(root+key,"pv","") as string;
            Version version;
            if (Version.TryParse(value,out version) && version>new Version(0,0,0,0)) return true;
        }
        return false;
    }

    Label Note(string text,int x,int y,int width,int height,float size,bool strong=false) {
        var label = new Label {Text=text,Font=new Font("Microsoft YaHei UI",size,strong?FontStyle.Bold:FontStyle.Regular),
            Bounds=new Rectangle(x,y,width,height),ForeColor=Ink,TextAlign=ContentAlignment.MiddleLeft};
        Controls.Add(label);
        return label;
    }
    Button ActionButton(string text,int x,int y,int width,int height,bool primary=false) {
        var button = new Button {Text=text,Bounds=new Rectangle(x,y,width,height),FlatStyle=FlatStyle.Flat,
            Font=new Font("Microsoft YaHei UI",10,primary?FontStyle.Bold:FontStyle.Regular),Cursor=Cursors.Hand,
            BackColor=primary?Ink:Color.White,ForeColor=primary?Color.White:Ink};
        button.FlatAppearance.BorderColor=primary?Ink:Color.FromArgb(215,219,226);
        Controls.Add(button);
        return button;
    }

    Setup() {
        SuspendLayout();
        Text=TitleText + "  ·  安装与维护";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        ClientSize=new Size(650,471);
        Font=new Font("Microsoft YaHei UI",10);
        MaximizeBox=false;
        FormBorderStyle=FormBorderStyle.FixedSingle;
        StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.None;
        BackColor=Color.FromArgb(247,248,250);
        var banner=Note("    产品营销工作台",0,0,650,84,18,true);
        banner.BackColor=Ink;
        banner.ForeColor=Color.White;
        var ver=Note("v"+Build.Version+"   /   Windows x64",433,24,209,37,10,true);
        ver.BackColor=Ink; ver.ForeColor=Gold; ver.BringToFront();
        Note("个人工作空间",28,103,595,29,12,true);
        Note("在这里保存产品、模板、Logo 和设置。程序单独安装到当前 Windows 账户。",28,137,610,26,9);
        entry=new TextBox {Bounds=new Rectangle(32,170,474,45),Multiline=true,ReadOnly=true,BackColor=Color.White,Font=new Font("Microsoft YaHei UI",9)};
        Controls.Add(entry);
        browse=ActionButton("选择文件夹",519,174,103,36);
        Note("首次使用可直接采用建议位置。已有资料请选择原工作空间，成品输出目录在工作台内设置。",28,218,593,47,9);
        export=ActionButton("导出资料",32,272,106,36);
        import=ActionButton("导入资料",148,272,106,36);
        remove=ActionButton("卸载程序",516,272,106,36);
        progress=new ProgressBar {Bounds=new Rectangle(32,329,590,5),Visible=false,Style=ProgressBarStyle.Marquee};
        Controls.Add(progress);
        hint=Note("",28,348,392,89,9);
        install=ActionButton("安装并打开",435,369,187,52,true);
        AcceptButton=install;
        if (Test!=null) {workspace=Path.Combine(Test,"workspace");Opacity=0;ShowInTaskbar=false;}
        else {
            string last=Path.Combine(Profile,"workspace.txt");
            try {if (File.Exists(last)) workspace=File.ReadAllText(last).Trim();} catch {}
            if (!Directory.Exists(workspace) || !Path.IsPathRooted(workspace)) {
                var docs=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
                workspace=Path.Combine(docs,"产品营销工作台资料");
            }
        }
        RefreshState();
        browse.Click+=(s,e)=>{
            using(var dialog=new FolderBrowserDialog{Description="选择空文件夹、原个人工作空间或旧版工作台目录",ShowNewFolderButton=true}) {
                if (Directory.Exists(workspace)) dialog.SelectedPath=workspace;
                if(dialog.ShowDialog(this)==DialogResult.OK) { workspace=dialog.SelectedPath; RefreshState(); }
            }
        };
        install.Click+=async(s,e)=>await Execute("install");
        export.Click+=async(s,e)=>await Execute("export");
        import.Click+=async(s,e)=>await Execute("import");
        remove.Click+=async(s,e)=>await Execute("remove");
        FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
        using(var g=CreateGraphics()) {
            float scale=g.DpiX/96f;
            ClientSize=new Size((int)Math.Round(650*scale),(int)Math.Round(471*scale));
            foreach(Control c in Controls)c.Scale(new SizeF(scale,scale));
        }
        ResumeLayout(true);
        if(Test!=null) Shown+=async(s,e)=>{
            using (var bitmap=new Bitmap(ClientSize.Width,ClientSize.Height)) {
                using(var panel=new Panel {Size=ClientSize,BackColor=BackColor,Font=Font}) {
                    using(var g=Graphics.FromImage(bitmap))g.Clear(BackColor);
                    for (int i=Controls.Count-1;i>=0;i--) {
                        var c=Controls[i];
                        if(!c.Visible)continue;
                        using(var surface=new Bitmap(c.Width,c.Height)){
                            c.DrawToBitmap(surface,c.ClientRectangle);
                            using(var g=Graphics.FromImage(bitmap))g.DrawImageUnscaled(surface,c.Left,c.Top);
                        }
                    }
                }
                bitmap.Save(Path.Combine(Test,"setup.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
            await Execute("install");
        };
    }

    void RefreshState() {
        entry.Text=workspace;
        entry.Select(0,0);
        bool prior=File.Exists(Path.Combine(workspace,".pmw-workspace.json")) || File.Exists(Path.Combine(workspace,"工作台.bat"));
        import.Enabled=true;
        export.Enabled=prior;
        string id;
        using (var buf=new MemoryStream(Utf8.GetBytes(workspace.TrimEnd('\\').ToLowerInvariant()))) id=Hash(buf).Substring(0,24);
        string home=Path.Combine(Profile,"apps",id);
        remove.Enabled=Test==null && prior && File.Exists(Path.Combine(home,"current.json")) && File.Exists(Path.Combine(home,"Launcher.exe"));
        install.Text=prior?"更新或修复并打开":"安装并打开";
        hint.Text=prior?"保留现有资料。请先关闭工作台和外部 AI 的工作台 MCP 服务。":
            "自动创建桌面快捷方式。换电脑时，可先导入这台电脑上的迁移备份。";
    }

    static string Hash(Stream input) {
        using(var sha=new SHA256CryptoServiceProvider())return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
    }
    static void ExtractResource(string name,string target,string digest) {
        using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.ReadWrite,FileShare.None)) {
            if(input==null)throw new IOException("安装组件缺失，请重新下载完整安装包。");
            input.CopyTo(output);output.Position=0;
            if(Hash(output)!=digest)throw new IOException("安装组件校验失败，请重新下载。");
        }
    }

    void Unpack(bool runtime) {
        string profile=Test??Profile;
        Directory.CreateDirectory(profile);
        if ((File.GetAttributes(profile)&FileAttributes.ReparsePoint)!=0)throw new IOException("安装位置不能是目录链接。");
        var temp=Path.Combine(profile,"st-"+Guid.NewGuid().ToString("N").Substring(0,16));
        if(Directory.Exists(temp))throw new IOException("安装暂存目录冲突。");
        Directory.CreateDirectory(temp);
        stage=temp;
        if(runtime || Test!=null) {
            var file=Path.Combine(stage,"MicrosoftEdgeWebView2RuntimeInstallerX64.exe");
            ExtractResource("webview",file,Build.WebViewHash);
            if(runtime && Test==null) {
                using(var p=Process.Start(new ProcessStartInfo(file,"/silent /install"){UseShellExecute=false,WorkingDirectory=stage})) {
                    if(!p.WaitForExit(300000) || !HasWebView())throw new IOException("WebView2 运行时安装未完成。请安装微软 Evergreen x64 运行时后重试。");
                }
            }
        }
        string zip=Path.Combine(stage,"desktop.zip");
        ExtractResource("desktop",zip,Build.DesktopHash);
        using(var stream=File.OpenRead(zip))
        using(var archive=new ZipArchive(stream,ZipArchiveMode.Read,false,Encoding.UTF8)) {
            string prefix="product-marketing-workbench-"+Build.Version+"-desktop-win-x64/";
            foreach(var item in archive.Entries) {
                string file=item.FullName.Replace('\\','/');
                if(!file.StartsWith(prefix,StringComparison.Ordinal))throw new IOException("程序目录不正确。");
                string relative=file.Substring(prefix.Length);
                if(relative.EndsWith("/"))continue;
                if(relative!="runtime/node.exe" && relative!="app/package.json" &&
                    !(relative.StartsWith("app/core/") && relative.EndsWith(".mjs")) &&
                    !(relative.StartsWith("app/workflows/") && relative.EndsWith(".mjs")) &&
                    !relative.StartsWith("app/node_modules/js-yaml/"))continue;
                if(relative.Contains(":")||relative.Contains(".."))throw new IOException("程序文件名异常。");
                var target=Path.GetFullPath(Path.Combine(stage,relative));
                if(!target.StartsWith(stage+"\\",StringComparison.OrdinalIgnoreCase))throw new IOException("安装目录越界。");
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using(var output=new FileStream(target,FileMode.CreateNew,FileAccess.Write))
                using(var source=item.Open())source.CopyTo(output);
            }
        }
    }

    static string Quote(string value) {
        if(!Path.IsPathRooted(value)||value.Contains("\"")||value.StartsWith(@"\\")||Path.GetPathRoot(value)==value)
            throw new IOException("请选本机磁盘中的独立文件夹。");
        return "\""+value.TrimEnd('\\')+"\"";
    }

    string Run(string action) {
        bool transfer=action=="export" || action=="import";
        string script=transfer?"core/workspace-transfer.mjs "+action:"core/setup.mjs --digest "+Build.DesktopHash;
        if(action!="import")script+=" --workspace "+Quote(workspace);
        if(action=="remove")script+=" --remove";
        if(Test!=null)script+=" --test "+Quote(Test);
        var opts=new ProcessStartInfo {
            FileName=Path.Combine(stage,"runtime","node.exe"),WorkingDirectory=Path.Combine(stage,"app"),Arguments=script,
            UseShellExecute=false,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Utf8,StandardErrorEncoding=Utf8,CreateNoWindow=true
        };
        foreach(var name in new[]{"NODE_OPTIONS","NODE_PATH","NODE_REPL_EXTERNAL_MODULE","NODE_INSPECT_RESUME_ON_START","NODE_EXTRA_CA_CERTS","ELECTRON_RUN_AS_NODE","PMW_DESKTOP_WORKSPACE"})
            opts.EnvironmentVariables.Remove(name);
        opts.EnvironmentVariables["LOCALAPPDATA"]=Test==null?Local:Path.Combine(Test,"profile");
        using(var p=Process.Start(opts)) {
            var output=p.StandardOutput.ReadToEndAsync();
            var errors=p.StandardError.ReadToEndAsync();
            p.WaitForExit();
            string text=output.Result.Trim();
            string error=errors.Result.Trim();
            if(p.ExitCode!=0) {
                if(transfer && (error=="" || p.ExitCode==2))return "";
                throw new IOException(error==""?"程序未能完成操作，请检查可用空间和权限。":error);
            }
            return text;
        }
    }

    async Task Execute(string action) {
        if(busy)return;
        if(Test==null) {
            Mutex mutex;
            if(Mutex.TryOpenExisting(@"Local\ProductMarketingWorkbench3",out mutex)) {
                mutex.Dispose();
                MessageBox.Show(this,"请先保存并退出工作台，再进行安装、维护或资料迁移。",TitleText);
                return;
            }
        }
        bool runtime=action=="install" && !HasWebView() && Test==null;
        if(runtime && MessageBox.Show(this,"检测到当前电脑缺少 Microsoft Edge WebView2。是否同时安装微软 WebView2 运行时？",TitleText,
            MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
        if(action=="remove" && MessageBox.Show(this,"确认卸载这个工作空间的程序和桌面快捷方式？\r\n\r\n"+workspace+
            "\r\n\r\n保留个人工作空间、产品和成品。请先关闭 MCP 服务。",TitleText,MessageBoxButtons.YesNo,
            MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
        bool done=false;
        busy=true;
        foreach(Control c in new Control[]{install,export,import,remove,browse})c.Enabled=false;
        progress.Visible=true;
        try {
            hint.Text=runtime?"正在安装微软 WebView2 运行时…":"正在校验安装包并准备程序…";
            await Task.Run(()=>Unpack(runtime));
            hint.Text=action=="install"?"正在创建快捷方式并验证工作台窗口…":"正在处理，请等待操作完成…";
            string value;
            bool free=true;
            using (var guard = action=="remove" ? new Mutex(false,@"Local\ProductMarketingWorkbench3",out free) : null) {
                if (!free) throw new IOException("工作台已启动，请关闭窗口后再卸载。");
                value=await Task.Run(()=>Run(action));
            }
            if(action=="install"){
                if(Test!=null)File.WriteAllText(Path.Combine(Test,"ready.txt"),value,Utf8);
                Result=0;done=true;
            }
            if(action=="import" && value!="")workspace=value;
            if(action=="remove") MessageBox.Show(this,"程序已卸载，个人资料已保留。",TitleText);
        } catch(Exception e) {Fail(e.Message);}
        finally {
            var temp=stage; stage=null;
            if(temp!=null && Directory.Exists(temp) && Path.GetDirectoryName(temp)==(Test??Profile) &&
                Path.GetFileName(temp).StartsWith("st-") && (File.GetAttributes(temp)&FileAttributes.ReparsePoint)==0)
                try{Directory.Delete(temp,true);}catch(IOException){}catch(UnauthorizedAccessException){}
            busy=false;
            progress.Visible=false;
            if(done||Test!=null)Close();
            else {install.Enabled=browse.Enabled=true;RefreshState();}
        }
    }
}
