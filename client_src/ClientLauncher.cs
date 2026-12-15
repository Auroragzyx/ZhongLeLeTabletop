using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace ZhongLeLeClient
{
    static class Program
    {
        private static string _rootDir;
        private static string _profileDir;
        private static string _winConfigPath;
        private static TcpListener _listener;
        private static volatile bool _running = true;
        private static volatile int _enginePid = 0;
        private static IntPtr _cachedHwnd = IntPtr.Zero;
        private static IntPtr _savedWindowedStyle = IntPtr.Zero;
        private static IntPtr _savedWindowedExStyle = IntPtr.Zero;

        private static string _curMode = "windowed";
        private static int _curWidth = 1440;
        private static int _curHeight = 900;

        // Win32 API for true desktop window mode (Fullscreen / Borderless / Windowed + Custom Resolution)
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool AdjustWindowRectEx(ref RECT lpRect, uint dwStyle, bool bMenu, uint dwExStyle);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("shell32.dll")]
        private static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore propertyStore);

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            int GetCount(out uint cProps);
            int GetAt(uint iProp, out PROPERTYKEY pkey);
            int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
            int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
            int Commit();
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        private struct PROPERTYKEY
        {
            public Guid fmtid;
            public uint pid;
            public PROPERTYKEY(string guid, uint p) { fmtid = new Guid(guid); pid = p; }
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct PROPVARIANT
        {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(8)] public IntPtr pwszVal;
        }

        private const uint WM_SETICON = 0x0080;
        private const int ICON_SMALL = 0;
        private const int ICON_BIG = 1;
        private static Icon _brandIconBig;
        private static Icon _brandIconSmall;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left, Top, Right, Bottom;
        }

        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;
        private const long WS_CAPTION = 0x00C00000L;
        private const long WS_THICKFRAME = 0x00040000L;
        private const long WS_MINIMIZEBOX = 0x00020000L;
        private const long WS_MAXIMIZEBOX = 0x00010000L;
        private const long WS_SYSMENU = 0x00080000L;
        private const long WS_OVERLAPPEDWINDOW = 0x00CF0000L;
        private const long WS_POPUP = 0x80000000L;
        private const long WS_VISIBLE = 0x10000000L;
        private const long WS_EX_DLGMODALFRAME = 0x00000001L;
        private const long WS_EX_CLIENTEDGE = 0x00000200L;
        private const long WS_EX_STATICEDGE = 0x00020000L;
        private const long WS_EX_WINDOWEDGE = 0x00000100L;

        private const uint SWP_FRAMECHANGED = 0x0020;
        private const uint SWP_SHOWWINDOW = 0x0040;
        private const uint SWP_NOOWNERZORDER = 0x0200;
        private const int SW_RESTORE = 9;
        private const int SM_CXSCREEN = 0;
        private const int SM_CYSCREEN = 1;
        private static readonly IntPtr HWND_TOP = new IntPtr(0);
        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".htm",  "text/html; charset=utf-8" },
            { ".js",   "application/javascript; charset=utf-8" },
            { ".css",  "text/css; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".glb",  "model/gltf-binary" },
            { ".gltf", "model/gltf+json" },
            { ".png",  "image/png" },
            { ".jpg",  "image/jpeg" },
            { ".jpeg", "image/jpeg" },
            { ".webp", "image/webp" },
            { ".svg",  "image/svg+xml" },
            { ".ico",  "image/x-icon" },
            { ".mp3",  "audio/mpeg" },
            { ".mp4",  "video/mp4" },
            { ".webm", "video/webm" },
            { ".wav",  "audio/wav" },
            { ".ogg",  "audio/ogg" },
            { ".woff2","font/woff2" },
            { ".wasm", "application/wasm" }
        };

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            _rootDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            string indexPath = Path.Combine(_rootDir, "index.html");
            if (!File.Exists(indexPath))
            {
                MessageBox.Show("未找到游戏主程序 index.html，请确认完整解压客户端目录后再运行。\n当前目录：" + _rootDir,
                    "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            bool createdNew;
            using (var mutex = new Mutex(true, "Global\\ZhongLeLeTabletopClient_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show("《众乐乐桌游》桌面客户端已在运行中！\n请在任务栏切换回游戏窗口。",
                        "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                _profileDir = Path.Combine(_rootDir, "ClientProfile");
                try { Directory.CreateDirectory(_profileDir); } catch { }
                _winConfigPath = Path.Combine(_profileDir, "window_config.json");
                LoadWindowConfig();

                int port = StartLocalServer();
                if (port <= 0)
                {
                    MessageBox.Show("无法启动内置本地资源服务，请检查防火墙或安全软件拦截。",
                        "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                string url = "http://127.0.0.1:" + port + "/index.html";
                string enginePath = FindDesktopEngine();
                if (string.IsNullOrEmpty(enginePath))
                {
                    MessageBox.Show("未检测到系统图形引擎（Edge / Chrome），请安装 Microsoft Edge 或 Google Chrome 后重试。",
                        "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    StopLocalServer();
                    return;
                }

                int initW = Math.Max(800, Math.Min(3840, _curWidth));
                int initH = Math.Max(600, Math.Min(2160, _curHeight));
                var argList = new List<string>
                {
                    "--app=\"" + url + "\"",
                    "--user-data-dir=\"" + _profileDir + "\"",
                    "--window-size=" + initW + "," + initH,
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-extensions",
                    "--disable-sync",
                    "--disable-background-networking",
                    "--disable-component-update",
                    "--disable-translate",
                    "--use-angle=d3d11",
                    "--force-dark-mode",
                    "--autoplay-policy=no-user-gesture-required",
                    "--enable-gpu-rasterization",
                    "--enable-zero-copy",
                    "--ignore-gpu-blocklist",
                    "--force-high-performance-gpu",
                    "--disable-background-timer-throttling",
                    "--disable-renderer-backgrounding",
                    "--disable-features=CalculateNativeWinOcclusion"
                };

                try
                {
                    var psi = new ProcessStartInfo
                    {
                        FileName = enginePath,
                        Arguments = string.Join(" ", argList.ToArray()),
                        WorkingDirectory = _rootDir,
                        UseShellExecute = false
                    };
                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null)
                        {
                            _enginePid = proc.Id;
                            // 窗口出现后按保存的窗口模式/分辨率精准应用一次
                            var initWinThread = new Thread(() =>
                            {
                                for (int i = 0; i < 40; i++)
                                {
                                    Thread.Sleep(150);
                                    IntPtr hw = FindClientWindow();
                                    if (hw != IntPtr.Zero)
                                    {
                                        ApplyNativeClientBranding(hw);
                                        ApplyWindowMode(_curMode, _curWidth, _curHeight, false);
                                        // 延迟再补刷一次图标，防止页面标题加载完毕后重置任务栏图标
                                        Thread.Sleep(600);
                                        ApplyNativeClientBranding(hw);
                                        break;
                                    }
                                }
                            }) { IsBackground = true };
                            initWinThread.Start();

                            proc.WaitForExit();
                        }
                    }
                }
                catch (Exception ex)
                {
                    MessageBox.Show("启动客户端窗口失败：" + ex.Message,
                        "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                finally
                {
                    StopLocalServer();
                }
            }
        }

        private static void LoadWindowConfig()
        {
            try
            {
                if (!File.Exists(_winConfigPath)) return;
                string txt = File.ReadAllText(_winConfigPath, Encoding.UTF8);
                var mMode = Regex.Match(txt, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
                var mW = Regex.Match(txt, "\"width\"\\s*:\\s*(\\d+)");
                var mH = Regex.Match(txt, "\"height\"\\s*:\\s*(\\d+)");
                if (mMode.Success) _curMode = mMode.Groups[1].Value;
                if (mW.Success) _curWidth = Math.Max(800, Math.Min(3840, int.Parse(mW.Groups[1].Value)));
                if (mH.Success) _curHeight = Math.Max(600, Math.Min(2160, int.Parse(mH.Groups[1].Value)));
            }
            catch { }
        }

        private static void SaveWindowConfig()
        {
            try
            {
                string json = string.Format("{{\"mode\":\"{0}\",\"width\":{1},\"height\":{2}}}", _curMode, _curWidth, _curHeight);
                File.WriteAllText(_winConfigPath, json, Encoding.UTF8);
            }
            catch { }
        }

        private static IntPtr FindClientWindow()
        {
            if (_cachedHwnd != IntPtr.Zero && IsWindow(_cachedHwnd) && IsWindowVisible(_cachedHwnd))
            {
                return _cachedHwnd;
            }
            IntPtr foundByPid = IntPtr.Zero;
            IntPtr foundByTitle = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                RECT rc;
                if (!GetWindowRect(hWnd, out rc)) return true;
                if ((rc.Right - rc.Left) < 300 || (rc.Bottom - rc.Top) < 200) return true;

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                var sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();

                if (_enginePid > 0 && pid == (uint)_enginePid)
                {
                    foundByPid = hWnd;
                    return false;
                }
                if (title.Contains("众乐乐桌游") || title.Contains("PARTY TABLETOP"))
                {
                    foundByTitle = hWnd;
                }
                return true;
            }, IntPtr.Zero);

            IntPtr res = (foundByPid != IntPtr.Zero) ? foundByPid : foundByTitle;
            if (res != IntPtr.Zero)
            {
                _cachedHwnd = res;
                if (_savedWindowedStyle == IntPtr.Zero)
                {
                    _savedWindowedStyle = GetWindowLongPtr64(res, GWL_STYLE);
                    _savedWindowedExStyle = GetWindowLongPtr64(res, GWL_EXSTYLE);
                }
            }
            return res;
        }

        private static void ApplyNativeClientBranding(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                // 1. 开启 Windows 10/11 原生深空暗黑标题栏，彻底告别白/浅蓝浏览器标题栏
                int useDark = 1;
                DwmSetWindowAttribute(hwnd, 20, ref useDark, 4);
                DwmSetWindowAttribute(hwnd, 19, ref useDark, 4);

                // 2. 替换窗口左上角、Alt+Tab 与任务栏图标为《众乐乐桌游》专属金色赛博齿轮图标
                string icoFile = Path.Combine(_rootDir, "favicon.ico");
                if (_brandIconBig == null)
                {
                    if (File.Exists(icoFile))
                    {
                        _brandIconBig = new Icon(icoFile, 48, 48);
                        _brandIconSmall = new Icon(icoFile, 16, 16);
                    }
                    else
                    {
                        var exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                        if (exeIcon != null) { _brandIconBig = exeIcon; _brandIconSmall = exeIcon; }
                    }
                }
                if (_brandIconBig != null) SendMessage(hwnd, WM_SETICON, new IntPtr(ICON_BIG), _brandIconBig.Handle);
                if (_brandIconSmall != null) SendMessage(hwnd, WM_SETICON, new IntPtr(ICON_SMALL), _brandIconSmall.Handle);

                // 3. 写入独立 Windows 任务栏 AppUserModelID 与图标资源，彻底脱离 Edge 任务栏分组与蓝浪图标
                Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
                IPropertyStore store;
                if (SHGetPropertyStoreForWindow(hwnd, ref iid, out store) == 0 && store != null)
                {
                    SetPropString(store, new PROPERTYKEY("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3", 5), "ZhongLeLe.Tabletop.DesktopClient");
                    SetPropString(store, new PROPERTYKEY("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3", 3), Application.ExecutablePath + ",0");
                    SetPropString(store, new PROPERTYKEY("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3", 4), "众乐乐桌游客户端");
                    SetPropString(store, new PROPERTYKEY("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3", 2), "\"" + Application.ExecutablePath + "\"");
                    store.Commit();
                    Marshal.ReleaseComObject(store);
                }
            }
            catch { }
        }

        private static void SetPropString(IPropertyStore store, PROPERTYKEY key, string val)
        {
            IntPtr ptr = Marshal.StringToCoTaskMemUni(val);
            try
            {
                var pv = new PROPVARIANT { vt = 31 /* VT_LPWSTR */, pwszVal = ptr };
                store.SetValue(ref key, ref pv);
            }
            finally
            {
                Marshal.FreeCoTaskMem(ptr);
            }
        }

        private static bool ApplyWindowMode(string mode, int reqW, int reqH, bool save)
        {
            IntPtr hwnd = FindClientWindow();
            if (hwnd == IntPtr.Zero) return false;

            int screenW = GetSystemMetrics(SM_CXSCREEN);
            int screenH = GetSystemMetrics(SM_CYSCREEN);
            if (screenW <= 0) screenW = 1920;
            if (screenH <= 0) screenH = 1080;

            mode = (mode ?? "windowed").ToLowerInvariant();
            if (mode != "fullscreen" && mode != "borderless" && mode != "windowed") mode = "windowed";
            reqW = Math.Max(800, Math.Min(3840, reqW > 0 ? reqW : _curWidth));
            reqH = Math.Max(600, Math.Min(2160, reqH > 0 ? reqH : _curHeight));

            _curMode = mode;
            if (mode == "windowed")
            {
                _curWidth = reqW;
                _curHeight = reqH;
            }
            if (save) SaveWindowConfig();

            ShowWindow(hwnd, SW_RESTORE);

            if (mode == "fullscreen" || mode == "borderless")
            {
                long style = GetWindowLongPtr64(hwnd, GWL_STYLE).ToInt64();
                long exStyle = GetWindowLongPtr64(hwnd, GWL_EXSTYLE).ToInt64();
                style &= ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU);
                style |= (WS_POPUP | WS_VISIBLE);
                exStyle &= ~(WS_EX_DLGMODALFRAME | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE | WS_EX_WINDOWEDGE);
                SetWindowLongPtr64(hwnd, GWL_STYLE, new IntPtr(style));
                SetWindowLongPtr64(hwnd, GWL_EXSTYLE, new IntPtr(exStyle));

                if (mode == "fullscreen")
                {
                    // 独占全屏：置顶覆盖任务栏铺满全物理分辨率
                    SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, screenW, screenH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
                }
                else
                {
                    // 无边框全屏：非置顶铺满全屏，Alt+Tab 秒切零黑屏
                    SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, screenW, screenH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
                }
            }
            else
            {
                // 窗口化：恢复标准窗口边框并按精确像素宽高在屏幕中央居中
                long targetStyle = (_savedWindowedStyle != IntPtr.Zero) ? _savedWindowedStyle.ToInt64() : (WS_OVERLAPPEDWINDOW | WS_VISIBLE);
                targetStyle |= (WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_VISIBLE);
                targetStyle &= ~WS_POPUP;
                long targetEx = (_savedWindowedExStyle != IntPtr.Zero) ? _savedWindowedExStyle.ToInt64() : WS_EX_WINDOWEDGE;
                SetWindowLongPtr64(hwnd, GWL_STYLE, new IntPtr(targetStyle));
                SetWindowLongPtr64(hwnd, GWL_EXSTYLE, new IntPtr(targetEx));

                int winW = Math.Min(reqW, screenW);
                int winH = Math.Min(reqH, screenH);
                int x = Math.Max(0, (screenW - winW) / 2);
                int y = Math.Max(0, (screenH - winH) / 2);
                SetWindowPos(hwnd, HWND_NOTOPMOST, x, y, winW, winH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
            }
            return true;
        }

        private static string FindDesktopEngine()
        {
            string[] candidates = new string[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };
            foreach (string c in candidates)
            {
                if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
            }
            return null;
        }

        private static int StartLocalServer()
        {
            int[] portsToTry = new int[] { 18926, 18927, 18928, 0 };
            foreach (int p in portsToTry)
            {
                try
                {
                    var l = new TcpListener(IPAddress.Loopback, p);
                    l.Start(64);
                    int actualPort = ((IPEndPoint)l.LocalEndpoint).Port;
                    _listener = l;
                    var acceptThread = new Thread(AcceptLoop) { IsBackground = true };
                    acceptThread.Start();
                    return actualPort;
                }
                catch { }
            }
            return -1;
        }

        private static void StopLocalServer()
        {
            _running = false;
            try { if (_listener != null) _listener.Stop(); } catch { }
        }

        private static void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    client.NoDelay = true;
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private static void HandleClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 5000;
                    client.SendTimeout = 15000;
                    using (NetworkStream ns = client.GetStream())
                    {
                        // 逐行读取 HTTP 头以安全支持 GET / HEAD / POST body
                        var headerBuf = new MemoryStream();
                        int prev3 = 0, prev2 = 0, prev1 = 0, cur = 0;
                        while ((cur = ns.ReadByte()) != -1)
                        {
                            headerBuf.WriteByte((byte)cur);
                            if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && cur == '\n') break;
                            if (headerBuf.Length > 32768) return;
                            prev3 = prev2; prev2 = prev1; prev1 = cur;
                        }
                        string headerStr = Encoding.ASCII.GetString(headerBuf.ToArray());
                        string[] lines = headerStr.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                        if (lines.Length == 0 || string.IsNullOrEmpty(lines[0])) return;
                        string[] parts = lines[0].Split(' ');
                        if (parts.Length < 2) return;
                        string method = parts[0].ToUpperInvariant();
                        string rawUrl = parts[1];

                        int contentLength = 0;
                        string rangeHeader = null;
                        for (int i = 1; i < lines.Length; i++)
                        {
                            if (lines[i].StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int.TryParse(lines[i].Substring(15).Trim(), out contentLength);
                            }
                            else if (lines[i].StartsWith("Range:", StringComparison.OrdinalIgnoreCase))
                            {
                                rangeHeader = lines[i].Substring(6).Trim();
                            }
                        }

                        if (method == "OPTIONS")
                        {
                            WriteJsonResponse(ns, 200, "{\"ok\":true}");
                            return;
                        }

                        int qIdx = rawUrl.IndexOf('?');
                        string pathOnly = (qIdx >= 0) ? rawUrl.Substring(0, qIdx) : rawUrl;

                        // 原生 Win32 窗口模式 & 分辨率控制 API
                        if (pathOnly.Equals("/api/window", StringComparison.OrdinalIgnoreCase))
                        {
                            int screenW = GetSystemMetrics(SM_CXSCREEN);
                            int screenH = GetSystemMetrics(SM_CYSCREEN);
                            if (method == "POST")
                            {
                                string body = "";
                                if (contentLength > 0 && contentLength < 65536)
                                {
                                    byte[] buf = new byte[contentLength];
                                    int read = 0;
                                    while (read < contentLength)
                                    {
                                        int n = ns.Read(buf, read, contentLength - read);
                                        if (n <= 0) break;
                                        read += n;
                                    }
                                    body = Encoding.UTF8.GetString(buf, 0, read);
                                }
                                var mMode = Regex.Match(body, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
                                var mW = Regex.Match(body, "\"width\"\\s*:\\s*(\\d+)");
                                var mH = Regex.Match(body, "\"height\"\\s*:\\s*(\\d+)");
                                string reqMode = mMode.Success ? mMode.Groups[1].Value : _curMode;
                                int reqW = mW.Success ? int.Parse(mW.Groups[1].Value) : _curWidth;
                                int reqH = mH.Success ? int.Parse(mH.Groups[1].Value) : _curHeight;
                                bool applied = ApplyWindowMode(reqMode, reqW, reqH, true);
                                string respJson = string.Format(
                                    "{{\"ok\":{0},\"clientNative\":true,\"mode\":\"{1}\",\"width\":{2},\"height\":{3},\"screenW\":{4},\"screenH\":{5}}}",
                                    applied ? "true" : "false", _curMode, _curWidth, _curHeight, screenW, screenH);
                                WriteJsonResponse(ns, 200, respJson);
                                return;
                            }
                            else
                            {
                                string respJson = string.Format(
                                    "{{\"ok\":true,\"clientNative\":true,\"mode\":\"{0}\",\"width\":{1},\"height\":{2},\"screenW\":{3},\"screenH\":{4}}}",
                                    _curMode, _curWidth, _curHeight, screenW, screenH);
                                WriteJsonResponse(ns, 200, respJson);
                                return;
                            }
                        }

                        if (method != "GET" && method != "HEAD")
                        {
                            WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed");
                            return;
                        }

                        string relPath = Uri.UnescapeDataString(pathOnly).TrimStart('/');
                        if (string.IsNullOrEmpty(relPath)) relPath = "index.html";
                        relPath = relPath.Replace('/', Path.DirectorySeparatorChar);

                        string fullPath = Path.GetFullPath(Path.Combine(_rootDir, relPath));
                        if (!fullPath.StartsWith(_rootDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
                        {
                            WriteSimpleResponse(ns, 404, "Not Found", "Not Found");
                            return;
                        }

                        string ext = Path.GetExtension(fullPath);
                        string mime;
                        if (!MimeTypes.TryGetValue(ext, out mime)) mime = "application/octet-stream";

                        var fi = new FileInfo(fullPath);
                        long totalLen = fi.Length;
                        bool isHtml = ext.Equals(".html", StringComparison.OrdinalIgnoreCase);
                        string cacheHeader = isHtml ? "no-cache" : "public, max-age=86400";

                        // 支持 HTTP Range 206 Partial Content，保证 1080p 60fps MP4 视频秒开丝滑流式播放！
                        if (!string.IsNullOrEmpty(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase) && totalLen > 0)
                        {
                            string spec = rangeHeader.Substring(6).Split(',')[0].Trim();
                            string[] bounds = spec.Split('-');
                            long start = 0;
                            long end = totalLen - 1;
                            if (bounds.Length == 2)
                            {
                                if (!string.IsNullOrEmpty(bounds[0])) long.TryParse(bounds[0], out start);
                                if (!string.IsNullOrEmpty(bounds[1])) long.TryParse(bounds[1], out end);
                            }
                            if (start < 0) start = 0;
                            if (end >= totalLen) end = totalLen - 1;
                            if (start > end) start = 0;
                            long partLen = end - start + 1;

                            string hdr206 =
                                "HTTP/1.1 206 Partial Content\r\n" +
                                "Content-Type: " + mime + "\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Range: bytes " + start + "-" + end + "/" + totalLen + "\r\n" +
                                "Content-Length: " + partLen + "\r\n" +
                                "Cache-Control: " + cacheHeader + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Connection: close\r\n\r\n";
                            byte[] hdr206Bytes = Encoding.ASCII.GetBytes(hdr206);
                            ns.Write(hdr206Bytes, 0, hdr206Bytes.Length);

                            if (method == "GET")
                            {
                                using (FileStream fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536))
                                {
                                    fs.Seek(start, SeekOrigin.Begin);
                                    byte[] buf = new byte[65536];
                                    long rem = partLen;
                                    while (rem > 0)
                                    {
                                        int n = fs.Read(buf, 0, (int)Math.Min(buf.Length, rem));
                                        if (n <= 0) break;
                                        ns.Write(buf, 0, n);
                                        rem -= n;
                                    }
                                }
                            }
                            ns.Flush();
                            return;
                        }

                        string hdr =
                            "HTTP/1.1 200 OK\r\n" +
                            "Content-Type: " + mime + "\r\n" +
                            "Accept-Ranges: bytes\r\n" +
                            "Content-Length: " + totalLen + "\r\n" +
                            "Cache-Control: " + cacheHeader + "\r\n" +
                            "Access-Control-Allow-Origin: *\r\n" +
                            "Connection: close\r\n\r\n";
                        byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
                        ns.Write(hdrBytes, 0, hdrBytes.Length);

                        if (method == "GET")
                        {
                            using (FileStream fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536))
                            {
                                fs.CopyTo(ns, 65536);
                            }
                        }
                        ns.Flush();
                    }
                }
                catch { }
            }
        }

        private static void WriteJsonResponse(NetworkStream ns, int code, string json)
        {
            byte[] b = Encoding.UTF8.GetBytes(json);
            string hdr =
                "HTTP/1.1 " + code + " OK\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: " + b.Length + "\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type\r\n" +
                "Connection: close\r\n\r\n";
            byte[] h = Encoding.ASCII.GetBytes(hdr);
            ns.Write(h, 0, h.Length);
            ns.Write(b, 0, b.Length);
            ns.Flush();
        }

        private static void WriteSimpleResponse(NetworkStream ns, int code, string reason, string body)
        {
            byte[] b = Encoding.UTF8.GetBytes(body);
            string hdr = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: " + b.Length + "\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n";
            byte[] h = Encoding.ASCII.GetBytes(hdr);
            ns.Write(h, 0, h.Length);
            ns.Write(b, 0, b.Length);
            ns.Flush();
        }
    }
}
