using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("众乐乐桌游桌面客户端")]
[assembly: AssemblyDescription("众乐乐桌游：多元桌游工坊 原生桌面客户端")]
[assembly: AssemblyProduct("众乐乐桌游：多元桌游工坊")]
[assembly: AssemblyCompany("ZhongLeLe Tabletop")]
[assembly: AssemblyVersion("0.6.1.0")]
[assembly: AssemblyFileVersion("0.6.1.0")]

namespace ZhongLeLeClient
{
    static class Program
    {
        private static string _rootDir;
        private static string _rootDirPrefix;
        private static string _indexPath;
        private static string _faviconPath;
        private static string _assetsDirPrefix;
        private static string _mapsDirPrefix;
        private static string _savedMapsDir;
        private static string _savedMapsDirPrefix;
        private static string _activeMapPath;
        private static string _savedGamesDir;
        private static string _savedGamesDirPrefix;
        private static readonly object _mapFileLock = new object();
        private static readonly object _saveFileLock = new object();
        private static readonly object _winConfigLock = new object();
        private const int MaxMapBodyBytes = 32 * 1024 * 1024;
        private static readonly Regex SaveKeyRegex = new Regex(@"^[a-zA-Z0-9_-]{1,40}\z", RegexOptions.Compiled);
        private static readonly Regex MapSlotKeyRegex = new Regex(@"^[a-zA-Z0-9_-]{1,48}\z", RegexOptions.Compiled);
        private static string _profileDir;
        private static string _winConfigPath;
        private static TcpListener _listener;
        private static volatile int _serverPort = 0;
        private static volatile bool _running = true;
        private static volatile int _enginePid = 0;
        private static volatile bool _brandingApplied = false;
        private static IntPtr _cachedHwnd = IntPtr.Zero;
        private static IntPtr _savedWindowedStyle = IntPtr.Zero;
        private static IntPtr _savedWindowedExStyle = IntPtr.Zero;

        private static string _curMode = "windowed";
        private static int _curWidth = 1440;
        private static int _curHeight = 900;

        // Win32 API for true desktop window mode (Fullscreen / Borderless / Windowed + Custom Resolution + High DPI)
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("shcore.dll")]
        private static extern int SetProcessDpiAwareness(int awareness);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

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

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        private const uint MONITOR_DEFAULTTOPRIMARY = 0x00000001;
        private const uint MONITOR_DEFAULTTONEAREST = 0x00000002;
        private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
        private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE = new IntPtr(-3);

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

        private static void EnableHighDpiAwareness()
        {
            try
            {
                if (SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) return;
                if (SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE)) return;
            }
            catch (EntryPointNotFoundException) { }
            catch (DllNotFoundException) { }
            catch { }

            try
            {
                if (SetProcessDpiAwareness(2 /* PROCESS_PER_MONITOR_DPI_AWARE */) == 0) return;
            }
            catch (EntryPointNotFoundException) { }
            catch (DllNotFoundException) { }
            catch { }

            try
            {
                SetProcessDPIAware();
            }
            catch { }
        }

        private static void InitializePaths(string rootDir)
        {
            _rootDir = Path.GetFullPath(rootDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            _rootDirPrefix = _rootDir.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? _rootDir
                : _rootDir + Path.DirectorySeparatorChar;
            _indexPath = Path.GetFullPath(Path.Combine(_rootDir, "index.html"));
            _faviconPath = Path.GetFullPath(Path.Combine(_rootDir, "favicon.ico"));
            string assetsDir = Path.GetFullPath(Path.Combine(_rootDir, "assets"));
            _assetsDirPrefix = assetsDir.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? assetsDir
                : assetsDir + Path.DirectorySeparatorChar;
            string mapsDir = Path.GetFullPath(Path.Combine(_rootDir, "maps"));
            _mapsDirPrefix = mapsDir.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? mapsDir
                : mapsDir + Path.DirectorySeparatorChar;
            _savedMapsDir = Path.GetFullPath(Path.Combine(_rootDir, "SavedMaps"));
            _savedMapsDirPrefix = _savedMapsDir.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? _savedMapsDir
                : _savedMapsDir + Path.DirectorySeparatorChar;
            _activeMapPath = Path.Combine(_savedMapsDir, "active_map.json");
            _savedGamesDir = Path.GetFullPath(Path.Combine(_rootDir, "SavedGames"));
            _savedGamesDirPrefix = _savedGamesDir.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? _savedGamesDir
                : _savedGamesDir + Path.DirectorySeparatorChar;
        }

        [STAThread]
        static void Main(string[] args)
        {
            EnableHighDpiAwareness();
            Application.EnableVisualStyles();
            InitializePaths(AppDomain.CurrentDomain.BaseDirectory);
            if (!File.Exists(_indexPath))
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
                    IntPtr existingHwnd = FindGameWindow(true);
                    if (existingHwnd != IntPtr.Zero)
                    {
                        try
                        {
                            if (IsIconic(existingHwnd))
                            {
                                ShowWindow(existingHwnd, SW_RESTORE);
                            }
                            SetForegroundWindow(existingHwnd);
                        }
                        catch { }
                        return;
                    }
                    MessageBox.Show("《众乐乐桌游》桌面客户端已在运行中！\n请在任务栏切换回游戏窗口。",
                        "众乐乐桌游 客户端", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                _profileDir = Path.Combine(_rootDir, "ClientProfile");
                try { Directory.CreateDirectory(_profileDir); } catch { }
                DisableEdgeMouseGesturesInProfile(_profileDir);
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
                    "--overscroll-history-navigation=0",
                    "--disable-features=CalculateNativeWinOcclusion,msEdgeMouseGestureSupported,msEdgeMouseGestureEnabled,msMouseGesture,msEdgeMiniMenu,OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation"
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
                            Stopwatch launchSw = Stopwatch.StartNew();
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
                                        _brandingApplied = true;
                                        // 延迟再补刷一次图标，防止页面标题加载完毕后重置任务栏图标
                                        Thread.Sleep(600);
                                        ApplyNativeClientBranding(hw);
                                        break;
                                    }
                                }
                            }) { IsBackground = true };
                            initWinThread.Start();

                            proc.WaitForExit();

                            // Edge Startup Boost / 常驻进程接管防误退：若启动进程 < 3s 返回，则定位已拉起的游戏窗口并持续等待其真正关闭
                            if (launchSw.ElapsedMilliseconds < 3000)
                            {
                                IntPtr gameHwnd = IntPtr.Zero;
                                for (int i = 0; i < 25; i++)
                                {
                                    gameHwnd = FindGameWindow(true);
                                    if (gameHwnd != IntPtr.Zero) break;
                                    Thread.Sleep(200);
                                }
                                if (gameHwnd != IntPtr.Zero)
                                {
                                    if (!_brandingApplied)
                                    {
                                        ApplyNativeClientBranding(gameHwnd);
                                        ApplyWindowMode(_curMode, _curWidth, _curHeight, false);
                                        _brandingApplied = true;
                                    }
                                    while (true)
                                    {
                                        Thread.Sleep(500);
                                        if (IsWindow(gameHwnd)) continue;
                                        IntPtr nextHwnd = FindGameWindow(true);
                                        if (nextHwnd != IntPtr.Zero)
                                        {
                                            gameHwnd = nextHwnd;
                                            continue;
                                        }
                                        break;
                                    }
                                }
                            }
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
                string txt = null;
                lock (_winConfigLock)
                {
                    if (string.IsNullOrEmpty(_winConfigPath) || !File.Exists(_winConfigPath)) return;
                    txt = File.ReadAllText(_winConfigPath, Encoding.UTF8);
                }
                if (string.IsNullOrEmpty(txt)) return;
                var mMode = Regex.Match(txt, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
                var mW = Regex.Match(txt, "\"width\"\\s*:\\s*(\\d+)");
                var mH = Regex.Match(txt, "\"height\"\\s*:\\s*(\\d+)");
                if (mMode.Success)
                {
                    string mode = mMode.Groups[1].Value.Trim().ToLowerInvariant();
                    if (mode == "windowed" || mode == "fullscreen" || mode == "borderless")
                    {
                        _curMode = mode;
                    }
                }
                int parsedW;
                if (mW.Success && int.TryParse(mW.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedW))
                {
                    _curWidth = Math.Max(800, Math.Min(3840, parsedW));
                }
                int parsedH;
                if (mH.Success && int.TryParse(mH.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedH))
                {
                    _curHeight = Math.Max(600, Math.Min(2160, parsedH));
                }
            }
            catch { }
        }

        private static void SaveWindowConfig()
        {
            if (string.IsNullOrEmpty(_winConfigPath)) return;
            string tmpPath = _winConfigPath + ".tmp";
            try
            {
                string json = string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"mode\":\"{0}\",\"width\":{1},\"height\":{2}}}",
                    _curMode, _curWidth, _curHeight);
                byte[] bytes = Encoding.UTF8.GetBytes(json);
                lock (_winConfigLock)
                {
                    if (!string.IsNullOrEmpty(_profileDir))
                    {
                        Directory.CreateDirectory(_profileDir);
                    }
                    using (var fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None, 4096))
                    {
                        fs.Write(bytes, 0, bytes.Length);
                        fs.Flush(true);
                    }
                    if (File.Exists(_winConfigPath))
                    {
                        try
                        {
                            File.Replace(tmpPath, _winConfigPath, null, true);
                        }
                        catch
                        {
                            Thread.Sleep(50);
                            File.Replace(tmpPath, _winConfigPath, null, true);
                        }
                    }
                    else
                    {
                        File.Move(tmpPath, _winConfigPath);
                    }
                }
            }
            catch
            {
                try
                {
                    if (File.Exists(tmpPath)) File.Delete(tmpPath);
                }
                catch { }
            }
        }

        private static IntPtr FindGameWindow(bool includeMinimized = false)
        {
            if (_cachedHwnd != IntPtr.Zero && IsWindow(_cachedHwnd) && IsWindowVisible(_cachedHwnd))
            {
                if (includeMinimized || !IsIconic(_cachedHwnd))
                {
                    return _cachedHwnd;
                }
            }

            IntPtr foundChrome = IntPtr.Zero;
            IntPtr foundFallback = IntPtr.Zero;
            EnumWindows((hWnd, lParam) =>
            {
                if (!IsWindowVisible(hWnd)) return true;
                bool iconic = IsIconic(hWnd);
                if (iconic && !includeMinimized) return true;
                if (!iconic)
                {
                    RECT rc;
                    if (!GetWindowRect(hWnd, out rc)) return true;
                    if ((rc.Right - rc.Left) < 300 || (rc.Bottom - rc.Top) < 200) return true;
                }

                var sbTitle = new StringBuilder(256);
                GetWindowText(hWnd, sbTitle, sbTitle.Capacity);
                string title = sbTitle.ToString();
                if (string.IsNullOrEmpty(title)) return true;
                if (title.IndexOf("众乐乐桌游", StringComparison.Ordinal) < 0 &&
                    title.IndexOf("PARTY TABLETOP", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    return true;
                }

                var sbClass = new StringBuilder(128);
                GetClassName(hWnd, sbClass, sbClass.Capacity);
                string cls = sbClass.ToString();
                if (cls.Equals("Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase))
                {
                    foundChrome = hWnd;
                    return false;
                }
                if (!cls.Equals("ConsoleWindowClass", StringComparison.OrdinalIgnoreCase) &&
                    !cls.Equals("CabinetWClass", StringComparison.OrdinalIgnoreCase) &&
                    !cls.Equals("CASCADIA_HOSTING_WINDOW_CLASS", StringComparison.OrdinalIgnoreCase))
                {
                    foundFallback = hWnd;
                }
                return true;
            }, IntPtr.Zero);

            return (foundChrome != IntPtr.Zero) ? foundChrome : foundFallback;
        }

        private static IntPtr FindClientWindow()
        {
            if (_cachedHwnd != IntPtr.Zero && IsWindow(_cachedHwnd) && IsWindowVisible(_cachedHwnd) && !IsIconic(_cachedHwnd))
            {
                return _cachedHwnd;
            }
            IntPtr foundByPid = IntPtr.Zero;
            if (_enginePid > 0)
            {
                EnumWindows((hWnd, lParam) =>
                {
                    if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
                    RECT rc;
                    if (!GetWindowRect(hWnd, out rc)) return true;
                    if ((rc.Right - rc.Left) < 300 || (rc.Bottom - rc.Top) < 200) return true;

                    uint pid;
                    GetWindowThreadProcessId(hWnd, out pid);
                    if (pid == (uint)_enginePid)
                    {
                        foundByPid = hWnd;
                        return false;
                    }
                    return true;
                }, IntPtr.Zero);
            }

            IntPtr res = (foundByPid != IntPtr.Zero) ? foundByPid : FindGameWindow(false);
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

        private static void GetMonitorBounds(IntPtr hwnd, out RECT rcMonitor, out RECT rcWork)
        {
            try
            {
                IntPtr hMon = (hwnd != IntPtr.Zero)
                    ? MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
                    : MonitorFromWindow(IntPtr.Zero, MONITOR_DEFAULTTOPRIMARY);
                if (hMon != IntPtr.Zero)
                {
                    var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
                    if (GetMonitorInfo(hMon, ref mi))
                    {
                        rcMonitor = mi.rcMonitor;
                        rcWork = mi.rcWork;
                        if ((rcMonitor.Right - rcMonitor.Left) > 0 && (rcMonitor.Bottom - rcMonitor.Top) > 0)
                        {
                            return;
                        }
                    }
                }
            }
            catch { }

            try
            {
                Rectangle bounds = Screen.PrimaryScreen.Bounds;
                Rectangle work = Screen.PrimaryScreen.WorkingArea;
                rcMonitor = new RECT { Left = bounds.Left, Top = bounds.Top, Right = bounds.Right, Bottom = bounds.Bottom };
                rcWork = new RECT { Left = work.Left, Top = work.Top, Right = work.Right, Bottom = work.Bottom };
                return;
            }
            catch { }

            rcMonitor = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
            rcWork = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1040 };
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

            RECT rcMon;
            RECT rcWork;
            GetMonitorBounds(hwnd, out rcMon, out rcWork);
            int monX = rcMon.Left;
            int monY = rcMon.Top;
            int monW = rcMon.Right - rcMon.Left;
            int monH = rcMon.Bottom - rcMon.Top;
            int workX = rcWork.Left;
            int workY = rcWork.Top;
            int workW = rcWork.Right - rcWork.Left;
            int workH = rcWork.Bottom - rcWork.Top;
            if (monW <= 0) monW = 1920;
            if (monH <= 0) monH = 1080;
            if (workW <= 0) workW = monW;
            if (workH <= 0) workH = monH;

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
                    // 独占全屏：按当前所在显示器真实物理边界置顶铺满
                    SetWindowPos(hwnd, HWND_TOPMOST, monX, monY, monW, monH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
                }
                else
                {
                    // 无边框全屏：按当前所在显示器真实边界非置顶铺满，Alt+Tab 秒切零黑屏
                    SetWindowPos(hwnd, HWND_NOTOPMOST, monX, monY, monW, monH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
                }
            }
            else
            {
                // 窗口化：恢复标准窗口边框并按精确像素宽高在当前显示器工作区中央居中
                long targetStyle = (_savedWindowedStyle != IntPtr.Zero) ? _savedWindowedStyle.ToInt64() : (WS_OVERLAPPEDWINDOW | WS_VISIBLE);
                targetStyle |= (WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_VISIBLE);
                targetStyle &= ~WS_POPUP;
                long targetEx = (_savedWindowedExStyle != IntPtr.Zero) ? _savedWindowedExStyle.ToInt64() : WS_EX_WINDOWEDGE;
                SetWindowLongPtr64(hwnd, GWL_STYLE, new IntPtr(targetStyle));
                SetWindowLongPtr64(hwnd, GWL_EXSTYLE, new IntPtr(targetEx));

                int winW = Math.Min(reqW, workW);
                int winH = Math.Min(reqH, workH);
                int x = workX + Math.Max(0, (workW - winW) / 2);
                int y = workY + Math.Max(0, (workH - winH) / 2);
                SetWindowPos(hwnd, HWND_NOTOPMOST, x, y, winW, winH, SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
            }
            return true;
        }

        private static void DisableEdgeMouseGesturesInProfile(string profileDir)
        {
            try
            {
                if (string.IsNullOrEmpty(profileDir)) return;
                string defaultDir = Path.Combine(profileDir, "Default");
                Directory.CreateDirectory(defaultDir);
                string prefPath = Path.Combine(defaultDir, "Preferences");
                const string disabledObj = "\"edge_mouse_gesture\":{\"enabled\":false,\"engaged\":false}";

                if (!File.Exists(prefPath))
                {
                    File.WriteAllText(prefPath, "{" + disabledObj + "}", new UTF8Encoding(false));
                    return;
                }

                string raw = File.ReadAllText(prefPath, Encoding.UTF8);
                if (string.IsNullOrEmpty(raw)) return;
                string trimmed = raw.Trim();
                if (!trimmed.StartsWith("{", StringComparison.Ordinal) || !trimmed.EndsWith("}", StringComparison.Ordinal)) return;

                string updated;
                var rx = new Regex("\"edge_mouse_gesture\"\\s*:\\s*\\{[^{}]*\\}", RegexOptions.CultureInvariant);
                if (rx.IsMatch(trimmed))
                {
                    updated = rx.Replace(trimmed, disabledObj);
                }
                else
                {
                    int lastBrace = trimmed.LastIndexOf('}');
                    if (lastBrace <= 0) return;
                    string before = trimmed.Substring(0, lastBrace).TrimEnd();
                    string sep = before.EndsWith("{", StringComparison.Ordinal) ? "" : ",";
                    updated = before + sep + disabledObj + "}";
                }

                if (!string.Equals(updated, raw, StringComparison.Ordinal))
                {
                    string tmpPath = prefPath + ".tmp";
                    File.WriteAllText(tmpPath, updated, new UTF8Encoding(false));
                    File.Replace(tmpPath, prefPath, null, true);
                }
            }
            catch { }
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
                    _serverPort = actualPort;
                    _running = true;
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
            _serverPort = 0;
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

        private static bool IsPathUnderRoot(string fullPath)
        {
            if (string.IsNullOrEmpty(fullPath) || string.IsNullOrEmpty(_rootDir)) return false;
            string normalized = Path.GetFullPath(fullPath);
            return normalized.Equals(_rootDir, StringComparison.OrdinalIgnoreCase) ||
                   normalized.StartsWith(_rootDirPrefix, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAllowedOrigin(string origin)
        {
            if (string.IsNullOrEmpty(origin) || _serverPort <= 0) return false;
            string trimmed = origin.Trim();
            string expectedIp = "http://127.0.0.1:" + _serverPort;
            string expectedLocal = "http://localhost:" + _serverPort;
            return trimmed.Equals(expectedIp, StringComparison.OrdinalIgnoreCase) ||
                   trimmed.Equals(expectedLocal, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAllowedReferer(string referer)
        {
            if (string.IsNullOrEmpty(referer) || _serverPort <= 0) return false;
            Uri uri;
            if (!Uri.TryCreate(referer.Trim(), UriKind.Absolute, out uri)) return false;
            if (!uri.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase)) return false;
            if (uri.Port != _serverPort) return false;
            return uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
                   uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsCsrfWriteAllowed(string method, string origin, string referer, string contentType, string secFetchSite, string customClientHeader)
        {
            if (method != "POST" && method != "DELETE" && method != "PUT" && method != "PATCH")
            {
                return true;
            }
            if (!string.IsNullOrEmpty(secFetchSite))
            {
                string sfs = secFetchSite.Trim();
                if (!sfs.Equals("same-origin", StringComparison.OrdinalIgnoreCase) &&
                    !sfs.Equals("none", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }
            if (!string.IsNullOrEmpty(origin) && !IsAllowedOrigin(origin))
            {
                return false;
            }
            if (!string.IsNullOrEmpty(referer) && !IsAllowedReferer(referer))
            {
                return false;
            }
            if (method == "POST")
            {
                bool hasJsonContentType = !string.IsNullOrEmpty(contentType) &&
                    contentType.IndexOf("application/json", StringComparison.OrdinalIgnoreCase) >= 0;
                bool hasCustomClient = !string.IsNullOrEmpty(customClientHeader) && customClientHeader.Trim() == "1";
                if (!hasJsonContentType)
                {
                    return false;
                }
                // 要求：POST 必须含 application/json，且不允许任何非本机端口 Origin/Referer（已在上方拒绝）；
                // 额外允许同源 Origin 或 X-ZLL-Client: 1 显式放行标记（兼容非浏览器本地脚本与桌面客户端 WebView）
                if (!string.IsNullOrEmpty(origin) && !IsAllowedOrigin(origin) && !hasCustomClient)
                {
                    return false;
                }
            }
            return true;
        }

        private static bool TryResolveWhitelistedStaticPath(string unescapedPath, out string fullPath)
        {
            fullPath = null;
            if (string.IsNullOrEmpty(unescapedPath) || unescapedPath.IndexOf('\0') >= 0) return false;

            string normalizedUrl = unescapedPath.Replace('\\', '/');
            if (normalizedUrl.Equals("/", StringComparison.Ordinal) ||
                normalizedUrl.Equals("/index.html", StringComparison.OrdinalIgnoreCase))
            {
                fullPath = _indexPath;
                return IsPathUnderRoot(fullPath);
            }
            if (normalizedUrl.Equals("/favicon.ico", StringComparison.OrdinalIgnoreCase))
            {
                fullPath = _faviconPath;
                return IsPathUnderRoot(fullPath);
            }

            string requiredPrefix = null;
            if (normalizedUrl.StartsWith("/assets/", StringComparison.OrdinalIgnoreCase))
            {
                requiredPrefix = _assetsDirPrefix;
            }
            else if (normalizedUrl.StartsWith("/maps/", StringComparison.OrdinalIgnoreCase))
            {
                requiredPrefix = _mapsDirPrefix;
            }
            else
            {
                return false;
            }

            string relPath = normalizedUrl.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            if (string.IsNullOrEmpty(relPath)) return false;

            string candidate;
            try
            {
                candidate = Path.GetFullPath(Path.Combine(_rootDir, relPath));
            }
            catch
            {
                return false;
            }

            if (!IsPathUnderRoot(candidate) ||
                !candidate.StartsWith(requiredPrefix, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            fullPath = candidate;
            return true;
        }

        private static string BuildCorsHeaders(string origin, bool includeMethods)
        {
            if (!IsAllowedOrigin(origin)) return "";
            string hdr = "Access-Control-Allow-Origin: " + origin.Trim() + "\r\nVary: Origin\r\n";
            if (includeMethods)
            {
                hdr += "Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS\r\n" +
                       "Access-Control-Allow-Headers: Content-Type, X-ZLL-Client\r\n";
            }
            return hdr;
        }

        private static string GetHttpReason(int code)
        {
            switch (code)
            {
                case 200: return "OK";
                case 400: return "Bad Request";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 405: return "Method Not Allowed";
                case 413: return "Payload Too Large";
                case 500: return "Internal Server Error";
                default: return "OK";
            }
        }

        private static bool ReadHttpHeader(NetworkStream ns, out byte[] headerBytes, out byte[] extraBodyBytes)
        {
            headerBytes = null;
            extraBodyBytes = null;
            const int maxHeaderBytes = 32768;
            byte[] chunk = new byte[4096];
            using (var ms = new MemoryStream())
            {
                while (ms.Length < maxHeaderBytes)
                {
                    int toRead = (int)Math.Min(chunk.Length, maxHeaderBytes - ms.Length);
                    int n = ns.Read(chunk, 0, toRead);
                    if (n <= 0) return false;
                    int prevLen = (int)ms.Length;
                    ms.Write(chunk, 0, n);

                    byte[] buf = ms.GetBuffer();
                    int totalLen = (int)ms.Length;
                    int searchStart = Math.Max(0, prevLen - 3);
                    for (int i = searchStart; i <= totalLen - 4; i++)
                    {
                        if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n')
                        {
                            headerBytes = new byte[i];
                            Buffer.BlockCopy(buf, 0, headerBytes, 0, i);
                            int bodyOffset = i + 4;
                            int extraLen = totalLen - bodyOffset;
                            extraBodyBytes = new byte[extraLen];
                            if (extraLen > 0) Buffer.BlockCopy(buf, bodyOffset, extraBodyBytes, 0, extraLen);
                            return true;
                        }
                    }
                }
            }
            return false;
        }

        private static byte[] ReadRequestBody(NetworkStream ns, byte[] extraBodyBytes, int contentLength, out bool complete)
        {
            complete = false;
            if (contentLength <= 0)
            {
                complete = true;
                return new byte[0];
            }
            byte[] body = new byte[contentLength];
            int read = 0;
            if (extraBodyBytes != null && extraBodyBytes.Length > 0)
            {
                int initial = Math.Min(extraBodyBytes.Length, contentLength);
                Buffer.BlockCopy(extraBodyBytes, 0, body, 0, initial);
                read = initial;
            }
            while (read < contentLength)
            {
                int n = ns.Read(body, read, contentLength - read);
                if (n <= 0) break;
                read += n;
            }
            complete = (read == contentLength);
            if (read < contentLength)
            {
                byte[] partial = new byte[read];
                Buffer.BlockCopy(body, 0, partial, 0, read);
                return partial;
            }
            return body;
        }

        private static void HandleActiveMapApi(NetworkStream ns, string method, byte[] extraBodyBytes, long contentLength, bool expect100Continue, string origin)
        {
            if (method == "GET" || method == "HEAD")
            {
                try
                {
                    byte[] fileBytes = null;
                    lock (_mapFileLock)
                    {
                        if (File.Exists(_activeMapPath))
                        {
                            fileBytes = File.ReadAllBytes(_activeMapPath);
                        }
                    }
                    if (fileBytes == null || fileBytes.Length == 0)
                    {
                        WriteJsonResponse(ns, 200, "{\"exists\":false,\"project\":null}", origin, method == "HEAD");
                        return;
                    }
                    WriteJsonBytesResponse(ns, 200, fileBytes, origin, method == "HEAD");
                }
                catch
                {
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"read_failed\"}", origin, method == "HEAD");
                }
                return;
            }

            if (method == "POST")
            {
                if (contentLength <= 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"empty_body\"}", origin);
                    return;
                }
                if (contentLength > MaxMapBodyBytes)
                {
                    WriteJsonResponse(ns, 413, "{\"ok\":false,\"error\":\"payload_too_large\",\"maxBytes\":33554432}", origin);
                    return;
                }
                if (expect100Continue && (extraBodyBytes == null || extraBodyBytes.Length == 0))
                {
                    byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                    ns.Write(cont, 0, cont.Length);
                    ns.Flush();
                }

                bool complete;
                byte[] rawBody = ReadRequestBody(ns, extraBodyBytes, (int)contentLength, out complete);
                if (!complete || rawBody.Length == 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"incomplete_body\"}", origin);
                    return;
                }

                int bomOffset = (rawBody.Length >= 3 && rawBody[0] == 0xEF && rawBody[1] == 0xBB && rawBody[2] == 0xBF) ? 3 : 0;
                byte[] cleanBytes;
                if (bomOffset > 0)
                {
                    cleanBytes = new byte[rawBody.Length - bomOffset];
                    Buffer.BlockCopy(rawBody, bomOffset, cleanBytes, 0, cleanBytes.Length);
                }
                else
                {
                    cleanBytes = rawBody;
                }

                string text;
                try
                {
                    text = new UTF8Encoding(false, true).GetString(cleanBytes);
                }
                catch (DecoderFallbackException)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_utf8\"}", origin);
                    return;
                }

                if (!IsValidJsonContainer(text))
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_json\"}", origin);
                    return;
                }

                try
                {
                    lock (_mapFileLock)
                    {
                        Directory.CreateDirectory(_savedMapsDir);
                        string tmpPath = _activeMapPath + ".tmp";
                        using (var fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                        {
                            fs.Write(cleanBytes, 0, cleanBytes.Length);
                            fs.Flush(true);
                        }
                        if (File.Exists(_activeMapPath))
                        {
                            try
                            {
                                File.Replace(tmpPath, _activeMapPath, null, true);
                            }
                            catch
                            {
                                Thread.Sleep(50);
                                File.Replace(tmpPath, _activeMapPath, null, true);
                            }
                        }
                        else
                        {
                            File.Move(tmpPath, _activeMapPath);
                        }
                    }
                    WriteJsonResponse(ns, 200, "{\"ok\":true,\"bytes\":" + cleanBytes.Length + "}", origin);
                }
                catch
                {
                    try
                    {
                        string tmpPath = _activeMapPath + ".tmp";
                        if (File.Exists(tmpPath)) File.Delete(tmpPath);
                    }
                    catch { }
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"write_failed\"}", origin);
                }
                return;
            }

            WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", origin);
        }

        private struct MapSlotMeta
        {
            public string Key;
            public long Bytes;
            public DateTime LastWriteUtc;
            public string UpdatedAt;
        }

        private static bool IsValidJsonContainer(string s)
        {
            if (string.IsNullOrEmpty(s)) return false;
            int pos = 0;
            SkipJsonWhitespace(s, ref pos);
            if (pos >= s.Length) return false;
            char first = s[pos];
            if (first != '{' && first != '[') return false;
            if (!ParseJsonValue(s, ref pos, 0)) return false;
            SkipJsonWhitespace(s, ref pos);
            return pos == s.Length;
        }

        private static void SkipJsonWhitespace(string s, ref int pos)
        {
            int len = s.Length;
            while (pos < len)
            {
                char c = s[pos];
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') pos++;
                else break;
            }
        }

        private static bool IsHexDigit(char c)
        {
            return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
        }

        private static bool ParseJsonString(string s, ref int pos)
        {
            int len = s.Length;
            if (pos >= len || s[pos] != '"') return false;
            pos++;
            while (pos < len)
            {
                char c = s[pos++];
                if (c == '"') return true;
                if (c < 0x20) return false;
                if (c == '\\')
                {
                    if (pos >= len) return false;
                    char esc = s[pos++];
                    switch (esc)
                    {
                        case '"':
                        case '\\':
                        case '/':
                        case 'b':
                        case 'f':
                        case 'n':
                        case 'r':
                        case 't':
                            break;
                        case 'u':
                            if (pos + 4 > len) return false;
                            if (!IsHexDigit(s[pos]) || !IsHexDigit(s[pos + 1]) || !IsHexDigit(s[pos + 2]) || !IsHexDigit(s[pos + 3]))
                                return false;
                            pos += 4;
                            break;
                        default:
                            return false;
                    }
                }
            }
            return false;
        }

        private static bool ParseJsonNumber(string s, ref int pos)
        {
            int len = s.Length;
            if (pos < len && s[pos] == '-') pos++;
            if (pos >= len) return false;
            if (s[pos] == '0')
            {
                pos++;
            }
            else if (s[pos] >= '1' && s[pos] <= '9')
            {
                pos++;
                while (pos < len && s[pos] >= '0' && s[pos] <= '9') pos++;
            }
            else
            {
                return false;
            }
            if (pos < len && s[pos] == '.')
            {
                pos++;
                if (pos >= len || s[pos] < '0' || s[pos] > '9') return false;
                while (pos < len && s[pos] >= '0' && s[pos] <= '9') pos++;
            }
            if (pos < len && (s[pos] == 'e' || s[pos] == 'E'))
            {
                pos++;
                if (pos < len && (s[pos] == '+' || s[pos] == '-')) pos++;
                if (pos >= len || s[pos] < '0' || s[pos] > '9') return false;
                while (pos < len && s[pos] >= '0' && s[pos] <= '9') pos++;
            }
            return true;
        }

        private static bool ParseJsonValue(string s, ref int pos, int depth)
        {
            if (depth > 256) return false;
            SkipJsonWhitespace(s, ref pos);
            int len = s.Length;
            if (pos >= len) return false;
            char c = s[pos];
            if (c == '{')
            {
                pos++;
                SkipJsonWhitespace(s, ref pos);
                if (pos < len && s[pos] == '}')
                {
                    pos++;
                    return true;
                }
                while (true)
                {
                    SkipJsonWhitespace(s, ref pos);
                    if (!ParseJsonString(s, ref pos)) return false;
                    SkipJsonWhitespace(s, ref pos);
                    if (pos >= len || s[pos] != ':') return false;
                    pos++;
                    if (!ParseJsonValue(s, ref pos, depth + 1)) return false;
                    SkipJsonWhitespace(s, ref pos);
                    if (pos >= len) return false;
                    if (s[pos] == ',')
                    {
                        pos++;
                        continue;
                    }
                    if (s[pos] == '}')
                    {
                        pos++;
                        return true;
                    }
                    return false;
                }
            }
            if (c == '[')
            {
                pos++;
                SkipJsonWhitespace(s, ref pos);
                if (pos < len && s[pos] == ']')
                {
                    pos++;
                    return true;
                }
                while (true)
                {
                    if (!ParseJsonValue(s, ref pos, depth + 1)) return false;
                    SkipJsonWhitespace(s, ref pos);
                    if (pos >= len) return false;
                    if (s[pos] == ',')
                    {
                        pos++;
                        continue;
                    }
                    if (s[pos] == ']')
                    {
                        pos++;
                        return true;
                    }
                    return false;
                }
            }
            if (c == '"') return ParseJsonString(s, ref pos);
            if (c == 't')
            {
                if (pos + 4 <= len && s[pos + 1] == 'r' && s[pos + 2] == 'u' && s[pos + 3] == 'e')
                {
                    pos += 4;
                    return true;
                }
                return false;
            }
            if (c == 'f')
            {
                if (pos + 5 <= len && s[pos + 1] == 'a' && s[pos + 2] == 'l' && s[pos + 3] == 's' && s[pos + 4] == 'e')
                {
                    pos += 5;
                    return true;
                }
                return false;
            }
            if (c == 'n')
            {
                if (pos + 4 <= len && s[pos + 1] == 'u' && s[pos + 2] == 'l' && s[pos + 3] == 'l')
                {
                    pos += 4;
                    return true;
                }
                return false;
            }
            if (c == '-' || (c >= '0' && c <= '9')) return ParseJsonNumber(s, ref pos);
            return false;
        }

        private static void HandleMapListApi(NetworkStream ns, string method, string origin)
        {
            if (method != "GET" && method != "HEAD")
            {
                WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", origin);
                return;
            }

            try
            {
                var items = new List<MapSlotMeta>();
                lock (_mapFileLock)
                {
                    if (Directory.Exists(_savedMapsDir))
                    {
                        string[] files = Directory.GetFiles(_savedMapsDir, "slot_*.json", SearchOption.TopDirectoryOnly);
                        for (int i = 0; i < files.Length; i++)
                        {
                            string fullPath;
                            try
                            {
                                fullPath = Path.GetFullPath(files[i]);
                            }
                            catch
                            {
                                continue;
                            }
                            if (!IsPathUnderRoot(fullPath) || !fullPath.StartsWith(_savedMapsDirPrefix, StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }
                            string fileName = Path.GetFileName(fullPath);
                            if (string.IsNullOrEmpty(fileName) ||
                                fileName.Length <= 10 ||
                                !fileName.StartsWith("slot_", StringComparison.OrdinalIgnoreCase) ||
                                !fileName.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }
                            string key = fileName.Substring(5, fileName.Length - 10);
                            if (!MapSlotKeyRegex.IsMatch(key))
                            {
                                continue;
                            }
                            try
                            {
                                var fi = new FileInfo(fullPath);
                                if (!fi.Exists) continue;
                                items.Add(new MapSlotMeta
                                {
                                    Key = key,
                                    Bytes = fi.Length,
                                    LastWriteUtc = fi.LastWriteTimeUtc,
                                    UpdatedAt = fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)
                                });
                            }
                            catch { }
                        }
                    }
                }

                items.Sort((a, b) =>
                {
                    int cmp = b.LastWriteUtc.CompareTo(a.LastWriteUtc);
                    if (cmp != 0) return cmp;
                    return string.Compare(a.Key, b.Key, StringComparison.Ordinal);
                });

                var sb = new StringBuilder();
                sb.Append("{\"ok\":true,\"maps\":[");
                for (int i = 0; i < items.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append("{\"key\":\"");
                    sb.Append(items[i].Key);
                    sb.Append("\",\"bytes\":");
                    sb.Append(items[i].Bytes);
                    sb.Append(",\"updatedAt\":\"");
                    sb.Append(items[i].UpdatedAt);
                    sb.Append("\"}");
                }
                sb.Append("]}");

                WriteJsonResponse(ns, 200, sb.ToString(), origin, method == "HEAD");
            }
            catch
            {
                WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"list_failed\"}", origin, method == "HEAD");
            }
        }

        private static void HandleMapSlotApi(NetworkStream ns, string method, string rawKey, byte[] extraBodyBytes, long contentLength, bool expect100Continue, string origin)
        {
            if (string.IsNullOrEmpty(rawKey) || !MapSlotKeyRegex.IsMatch(rawKey))
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            string slotPath;
            try
            {
                slotPath = Path.GetFullPath(Path.Combine(_savedMapsDir, "slot_" + rawKey + ".json"));
            }
            catch
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            if (!IsPathUnderRoot(slotPath) || !slotPath.StartsWith(_savedMapsDirPrefix, StringComparison.OrdinalIgnoreCase))
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            if (method == "GET" || method == "HEAD")
            {
                try
                {
                    byte[] fileBytes = null;
                    lock (_mapFileLock)
                    {
                        if (File.Exists(slotPath))
                        {
                            fileBytes = File.ReadAllBytes(slotPath);
                        }
                    }
                    if (fileBytes == null || fileBytes.Length == 0)
                    {
                        WriteJsonResponse(ns, 200, "{\"exists\":false,\"project\":null}", origin, method == "HEAD");
                        return;
                    }
                    WriteJsonBytesResponse(ns, 200, fileBytes, origin, method == "HEAD");
                }
                catch
                {
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"read_failed\"}", origin, method == "HEAD");
                }
                return;
            }

            if (method == "POST")
            {
                if (contentLength <= 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"empty_body\"}", origin);
                    return;
                }
                if (contentLength > MaxMapBodyBytes)
                {
                    WriteJsonResponse(ns, 413, "{\"ok\":false,\"error\":\"payload_too_large\",\"maxBytes\":33554432}", origin);
                    return;
                }
                if (expect100Continue && (extraBodyBytes == null || extraBodyBytes.Length == 0))
                {
                    byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                    ns.Write(cont, 0, cont.Length);
                    ns.Flush();
                }

                bool complete;
                byte[] rawBody = ReadRequestBody(ns, extraBodyBytes, (int)contentLength, out complete);
                if (!complete || rawBody.Length == 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"incomplete_body\"}", origin);
                    return;
                }

                int bomOffset = (rawBody.Length >= 3 && rawBody[0] == 0xEF && rawBody[1] == 0xBB && rawBody[2] == 0xBF) ? 3 : 0;
                byte[] cleanBytes;
                if (bomOffset > 0)
                {
                    cleanBytes = new byte[rawBody.Length - bomOffset];
                    Buffer.BlockCopy(rawBody, bomOffset, cleanBytes, 0, cleanBytes.Length);
                }
                else
                {
                    cleanBytes = rawBody;
                }

                string text;
                try
                {
                    text = new UTF8Encoding(false, true).GetString(cleanBytes);
                }
                catch (DecoderFallbackException)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_utf8\"}", origin);
                    return;
                }

                if (!IsValidJsonContainer(text))
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_json\"}", origin);
                    return;
                }

                string tmpPath = slotPath + ".tmp";
                try
                {
                    lock (_mapFileLock)
                    {
                        Directory.CreateDirectory(_savedMapsDir);
                        using (var fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                        {
                            fs.Write(cleanBytes, 0, cleanBytes.Length);
                            fs.Flush(true);
                        }
                        if (File.Exists(slotPath))
                        {
                            try
                            {
                                File.Replace(tmpPath, slotPath, null, true);
                            }
                            catch
                            {
                                Thread.Sleep(50);
                                File.Replace(tmpPath, slotPath, null, true);
                            }
                        }
                        else
                        {
                            File.Move(tmpPath, slotPath);
                        }
                    }
                    WriteJsonResponse(ns, 200, "{\"ok\":true,\"key\":\"" + rawKey + "\",\"bytes\":" + cleanBytes.Length + "}", origin);
                }
                catch
                {
                    try
                    {
                        if (File.Exists(tmpPath)) File.Delete(tmpPath);
                    }
                    catch { }
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"write_failed\"}", origin);
                }
                return;
            }

            if (method == "DELETE")
            {
                try
                {
                    lock (_mapFileLock)
                    {
                        if (File.Exists(slotPath))
                        {
                            File.Delete(slotPath);
                        }
                    }
                    WriteJsonResponse(ns, 200, "{\"ok\":true}", origin);
                }
                catch
                {
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"delete_failed\"}", origin);
                }
                return;
            }

            WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", origin);
        }

        private static void HandleGameSaveApi(NetworkStream ns, string method, string rawKey, byte[] extraBodyBytes, long contentLength, bool expect100Continue, string origin)
        {
            if (string.IsNullOrEmpty(rawKey) || !SaveKeyRegex.IsMatch(rawKey))
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            string savePath;
            try
            {
                savePath = Path.GetFullPath(Path.Combine(_savedGamesDir, rawKey + ".json"));
            }
            catch
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            if (!IsPathUnderRoot(savePath) || !savePath.StartsWith(_savedGamesDirPrefix, StringComparison.OrdinalIgnoreCase))
            {
                WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_key\"}", origin, method == "HEAD");
                return;
            }

            if (method == "GET" || method == "HEAD")
            {
                try
                {
                    byte[] fileBytes = null;
                    lock (_saveFileLock)
                    {
                        if (File.Exists(savePath))
                        {
                            fileBytes = File.ReadAllBytes(savePath);
                        }
                    }
                    if (fileBytes == null || fileBytes.Length == 0)
                    {
                        WriteJsonResponse(ns, 200, "{\"exists\":false,\"data\":null}", origin, method == "HEAD");
                        return;
                    }
                    WriteJsonBytesResponse(ns, 200, fileBytes, origin, method == "HEAD");
                }
                catch
                {
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"read_failed\"}", origin, method == "HEAD");
                }
                return;
            }

            if (method == "POST")
            {
                if (contentLength <= 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"empty_body\"}", origin);
                    return;
                }
                if (contentLength > MaxMapBodyBytes)
                {
                    WriteJsonResponse(ns, 413, "{\"ok\":false,\"error\":\"payload_too_large\",\"maxBytes\":33554432}", origin);
                    return;
                }
                if (expect100Continue && (extraBodyBytes == null || extraBodyBytes.Length == 0))
                {
                    byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                    ns.Write(cont, 0, cont.Length);
                    ns.Flush();
                }

                bool complete;
                byte[] rawBody = ReadRequestBody(ns, extraBodyBytes, (int)contentLength, out complete);
                if (!complete || rawBody.Length == 0)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"incomplete_body\"}", origin);
                    return;
                }

                int bomOffset = (rawBody.Length >= 3 && rawBody[0] == 0xEF && rawBody[1] == 0xBB && rawBody[2] == 0xBF) ? 3 : 0;
                byte[] cleanBytes;
                if (bomOffset > 0)
                {
                    cleanBytes = new byte[rawBody.Length - bomOffset];
                    Buffer.BlockCopy(rawBody, bomOffset, cleanBytes, 0, cleanBytes.Length);
                }
                else
                {
                    cleanBytes = rawBody;
                }

                string text;
                try
                {
                    text = new UTF8Encoding(false, true).GetString(cleanBytes);
                }
                catch (DecoderFallbackException)
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_utf8\"}", origin);
                    return;
                }

                if (!IsValidJsonContainer(text))
                {
                    WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_json\"}", origin);
                    return;
                }

                string tmpPath = savePath + ".tmp";
                try
                {
                    lock (_saveFileLock)
                    {
                        Directory.CreateDirectory(_savedGamesDir);
                        using (var fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                        {
                            fs.Write(cleanBytes, 0, cleanBytes.Length);
                            fs.Flush(true);
                        }
                        if (File.Exists(savePath))
                        {
                            try
                            {
                                File.Replace(tmpPath, savePath, null, true);
                            }
                            catch
                            {
                                Thread.Sleep(50);
                                File.Replace(tmpPath, savePath, null, true);
                            }
                        }
                        else
                        {
                            File.Move(tmpPath, savePath);
                        }
                    }
                    WriteJsonResponse(ns, 200, "{\"ok\":true,\"bytes\":" + cleanBytes.Length + "}", origin);
                }
                catch
                {
                    try
                    {
                        if (File.Exists(tmpPath)) File.Delete(tmpPath);
                    }
                    catch { }
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"write_failed\"}", origin);
                }
                return;
            }

            if (method == "DELETE")
            {
                try
                {
                    lock (_saveFileLock)
                    {
                        if (File.Exists(savePath))
                        {
                            File.Delete(savePath);
                        }
                    }
                    WriteJsonResponse(ns, 200, "{\"ok\":true}", origin);
                }
                catch
                {
                    WriteJsonResponse(ns, 500, "{\"ok\":false,\"error\":\"delete_failed\"}", origin);
                }
                return;
            }

            WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", origin);
        }

        private static void HandleClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 10000;
                    client.SendTimeout = 15000;
                    using (NetworkStream ns = client.GetStream())
                    {
                        // 块缓冲读取 HTTP 请求头并保留已预读的 Body 片段，提升吞吐并完整支持 GET / HEAD / POST
                        byte[] headerBytes;
                        byte[] extraBodyBytes;
                        if (!ReadHttpHeader(ns, out headerBytes, out extraBodyBytes)) return;

                        string headerStr = Encoding.ASCII.GetString(headerBytes);
                        string[] lines = headerStr.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                        if (lines.Length == 0 || string.IsNullOrEmpty(lines[0])) return;
                        string[] parts = lines[0].Split(' ');
                        if (parts.Length < 2) return;
                        string method = parts[0].ToUpperInvariant();
                        string rawUrl = parts[1];

                        long contentLength = 0;
                        string rangeHeader = null;
                        string originHeader = null;
                        string refererHeader = null;
                        string contentTypeHeader = null;
                        string secFetchSiteHeader = null;
                        string customClientHeader = null;
                        bool expect100Continue = false;
                        for (int i = 1; i < lines.Length; i++)
                        {
                            string line = lines[i];
                            if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                long parsedLen;
                                if (long.TryParse(line.Substring(15).Trim(), out parsedLen) && parsedLen >= 0)
                                {
                                    contentLength = parsedLen;
                                }
                            }
                            else if (line.StartsWith("Range:", StringComparison.OrdinalIgnoreCase))
                            {
                                rangeHeader = line.Substring(6).Trim();
                            }
                            else if (line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                            {
                                originHeader = line.Substring(7).Trim();
                            }
                            else if (line.StartsWith("Referer:", StringComparison.OrdinalIgnoreCase))
                            {
                                refererHeader = line.Substring(8).Trim();
                            }
                            else if (line.StartsWith("Content-Type:", StringComparison.OrdinalIgnoreCase))
                            {
                                contentTypeHeader = line.Substring(13).Trim();
                            }
                            else if (line.StartsWith("Sec-Fetch-Site:", StringComparison.OrdinalIgnoreCase))
                            {
                                secFetchSiteHeader = line.Substring(15).Trim();
                            }
                            else if (line.StartsWith("X-ZLL-Client:", StringComparison.OrdinalIgnoreCase))
                            {
                                customClientHeader = line.Substring(13).Trim();
                            }
                            else if (line.StartsWith("Expect:", StringComparison.OrdinalIgnoreCase))
                            {
                                if (line.Substring(7).IndexOf("100-continue", StringComparison.OrdinalIgnoreCase) >= 0)
                                {
                                    expect100Continue = true;
                                }
                            }
                        }

                        if (method == "OPTIONS")
                        {
                            if (!string.IsNullOrEmpty(originHeader) && !IsAllowedOrigin(originHeader))
                            {
                                WriteJsonResponse(ns, 403, "{\"ok\":false,\"error\":\"forbidden_origin\"}", originHeader);
                                return;
                            }
                            WriteJsonResponse(ns, 200, "{\"ok\":true}", originHeader);
                            return;
                        }

                        int qIdx = rawUrl.IndexOf('?');
                        string pathOnly = (qIdx >= 0) ? rawUrl.Substring(0, qIdx) : rawUrl;

                        if (pathOnly.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsCsrfWriteAllowed(method, originHeader, refererHeader, contentTypeHeader, secFetchSiteHeader, customClientHeader))
                            {
                                WriteJsonResponse(ns, 403, "{\"ok\":false,\"error\":\"forbidden_origin\"}", originHeader);
                                return;
                            }
                        }

                        // 独立磁盘地图落盘 API：彻底解决换端口或清缓存丢失自定义地图
                        if (pathOnly.Equals("/api/maps/active", StringComparison.OrdinalIgnoreCase))
                        {
                            HandleActiveMapApi(ns, method, extraBodyBytes, contentLength, expect100Continue, originHeader);
                            return;
                        }

                        // 多地图库磁盘 API（SavedMaps/slot_{key}.json，严格校验 key 防路径穿越）
                        if (pathOnly.Equals("/api/maps/list", StringComparison.OrdinalIgnoreCase))
                        {
                            HandleMapListApi(ns, method, originHeader);
                            return;
                        }
                        if (pathOnly.StartsWith("/api/maps/slot/", StringComparison.OrdinalIgnoreCase) ||
                            pathOnly.Equals("/api/maps/slot", StringComparison.OrdinalIgnoreCase))
                        {
                            string rawKey = pathOnly.Length > 15 ? pathOnly.Substring(15) : "";
                            HandleMapSlotApi(ns, method, rawKey, extraBodyBytes, contentLength, expect100Continue, originHeader);
                            return;
                        }

                        // 通用对局存档磁盘 API（SavedGames/{key}.json，严格校验 key 防路径穿越）
                        if (pathOnly.StartsWith("/api/saves/", StringComparison.OrdinalIgnoreCase) ||
                            pathOnly.Equals("/api/saves", StringComparison.OrdinalIgnoreCase))
                        {
                            string rawKey = pathOnly.Length > 11 ? pathOnly.Substring(11) : "";
                            HandleGameSaveApi(ns, method, rawKey, extraBodyBytes, contentLength, expect100Continue, originHeader);
                            return;
                        }

                        // 原生 Win32 窗口模式 & 分辨率控制 API
                        if (pathOnly.Equals("/api/window", StringComparison.OrdinalIgnoreCase))
                        {
                            RECT rcMon;
                            RECT rcWork;
                            GetMonitorBounds(FindClientWindow(), out rcMon, out rcWork);
                            int screenW = Math.Max(800, rcMon.Right - rcMon.Left);
                            int screenH = Math.Max(600, rcMon.Bottom - rcMon.Top);
                            if (method == "POST")
                            {
                                if (contentLength > 65536)
                                {
                                    WriteJsonResponse(ns, 413, "{\"ok\":false,\"error\":\"payload_too_large\"}", originHeader);
                                    return;
                                }
                                string body = "";
                                if (contentLength > 0)
                                {
                                    if (expect100Continue && (extraBodyBytes == null || extraBodyBytes.Length == 0))
                                    {
                                        byte[] cont = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
                                        ns.Write(cont, 0, cont.Length);
                                        ns.Flush();
                                    }
                                    bool complete;
                                    byte[] buf = ReadRequestBody(ns, extraBodyBytes, (int)contentLength, out complete);
                                    if (!complete)
                                    {
                                        WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"incomplete_body\"}", originHeader);
                                        return;
                                    }
                                    body = Encoding.UTF8.GetString(buf, 0, buf.Length);
                                    if (!IsValidJsonContainer(body))
                                    {
                                        WriteJsonResponse(ns, 400, "{\"ok\":false,\"error\":\"invalid_json\"}", originHeader);
                                        return;
                                    }
                                }
                                var mMode = Regex.Match(body, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
                                var mW = Regex.Match(body, "\"width\"\\s*:\\s*(\\d+)");
                                var mH = Regex.Match(body, "\"height\"\\s*:\\s*(\\d+)");
                                string reqMode = mMode.Success ? mMode.Groups[1].Value : _curMode;
                                int reqW = _curWidth;
                                int parsedW;
                                if (mW.Success && int.TryParse(mW.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedW))
                                {
                                    reqW = Math.Max(800, Math.Min(3840, parsedW));
                                }
                                int reqH = _curHeight;
                                int parsedH;
                                if (mH.Success && int.TryParse(mH.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedH))
                                {
                                    reqH = Math.Max(600, Math.Min(2160, parsedH));
                                }
                                bool applied = ApplyWindowMode(reqMode, reqW, reqH, true);
                                GetMonitorBounds(FindClientWindow(), out rcMon, out rcWork);
                                screenW = Math.Max(800, rcMon.Right - rcMon.Left);
                                screenH = Math.Max(600, rcMon.Bottom - rcMon.Top);
                                string respJson = string.Format(
                                    CultureInfo.InvariantCulture,
                                    "{{\"ok\":{0},\"clientNative\":true,\"mode\":\"{1}\",\"width\":{2},\"height\":{3},\"screenW\":{4},\"screenH\":{5}}}",
                                    applied ? "true" : "false", _curMode, _curWidth, _curHeight, screenW, screenH);
                                WriteJsonResponse(ns, 200, respJson, originHeader);
                                return;
                            }
                            else if (method == "GET" || method == "HEAD")
                            {
                                string respJson = string.Format(
                                    CultureInfo.InvariantCulture,
                                    "{{\"ok\":true,\"clientNative\":true,\"mode\":\"{0}\",\"width\":{1},\"height\":{2},\"screenW\":{3},\"screenH\":{4}}}",
                                    _curMode, _curWidth, _curHeight, screenW, screenH);
                                WriteJsonResponse(ns, 200, respJson, originHeader, method == "HEAD");
                                return;
                            }
                            else
                            {
                                WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", originHeader);
                                return;
                            }
                        }

                        if (method != "GET" && method != "HEAD")
                        {
                            WriteSimpleResponse(ns, 405, "Method Not Allowed", "Method Not Allowed", originHeader);
                            return;
                        }

                        string unescapedPath;
                        try
                        {
                            unescapedPath = Uri.UnescapeDataString(pathOnly);
                        }
                        catch
                        {
                            WriteSimpleResponse(ns, 400, "Bad Request", "Bad Request", originHeader);
                            return;
                        }

                        string fullPath;
                        if (!TryResolveWhitelistedStaticPath(unescapedPath, out fullPath))
                        {
                            WriteSimpleResponse(ns, 403, "Forbidden", "Forbidden", originHeader);
                            return;
                        }

                        if (!File.Exists(fullPath))
                        {
                            WriteSimpleResponse(ns, 404, "Not Found", "Not Found", originHeader);
                            return;
                        }

                        string ext = Path.GetExtension(fullPath);
                        string mime;
                        if (!MimeTypes.TryGetValue(ext, out mime)) mime = "application/octet-stream";

                        var fi = new FileInfo(fullPath);
                        long totalLen = fi.Length;
                        bool isNoCache =
                            ext.Equals(".html", StringComparison.OrdinalIgnoreCase) ||
                            ext.Equals(".htm", StringComparison.OrdinalIgnoreCase) ||
                            ext.Equals(".js", StringComparison.OrdinalIgnoreCase) ||
                            ext.Equals(".css", StringComparison.OrdinalIgnoreCase) ||
                            ext.Equals(".json", StringComparison.OrdinalIgnoreCase);
                        string cacheHeader = isNoCache ? "no-cache" : "public, max-age=86400";
                        string corsHeader = BuildCorsHeaders(originHeader, false);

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
                                corsHeader +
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
                            corsHeader +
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
                finally
                {
                    try
                    {
                        if (client.Connected)
                        {
                            client.Client.Shutdown(SocketShutdown.Send);
                            int drained = 0;
                            byte[] drainBuf = new byte[4096];
                            while (client.Available > 0 && drained < 65536)
                            {
                                int n = client.Client.Receive(drainBuf, 0, Math.Min(drainBuf.Length, client.Available), SocketFlags.None);
                                if (n <= 0) break;
                                drained += n;
                            }
                        }
                    }
                    catch { }
                }
            }
        }

        private static void WriteJsonResponse(NetworkStream ns, int code, string json, string origin = null, bool headOnly = false)
        {
            WriteJsonBytesResponse(ns, code, Encoding.UTF8.GetBytes(json), origin, headOnly);
        }

        private static void WriteJsonBytesResponse(NetworkStream ns, int code, byte[] bodyBytes, string origin = null, bool headOnly = false)
        {
            string hdr =
                "HTTP/1.1 " + code + " " + GetHttpReason(code) + "\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: " + bodyBytes.Length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                BuildCorsHeaders(origin, true) +
                "Connection: close\r\n\r\n";
            byte[] h = Encoding.ASCII.GetBytes(hdr);
            ns.Write(h, 0, h.Length);
            if (!headOnly && bodyBytes.Length > 0)
            {
                ns.Write(bodyBytes, 0, bodyBytes.Length);
            }
            ns.Flush();
        }

        private static void WriteSimpleResponse(NetworkStream ns, int code, string reason, string body, string origin = null)
        {
            byte[] b = Encoding.UTF8.GetBytes(body);
            string hdr =
                "HTTP/1.1 " + code + " " + reason + "\r\n" +
                "Content-Type: text/plain; charset=utf-8\r\n" +
                "Content-Length: " + b.Length + "\r\n" +
                BuildCorsHeaders(origin, false) +
                "Connection: close\r\n\r\n";
            byte[] h = Encoding.ASCII.GetBytes(hdr);
            ns.Write(h, 0, h.Length);
            ns.Write(b, 0, b.Length);
            ns.Flush();
        }
    }
}
