using System;
using System.Diagnostics;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;
using Microsoft.Win32;

namespace WorkMonitor
{
    class Program
    {
        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        private static readonly HttpClient client = new HttpClient();
        private static string apiUrl = "http://127.0.0.1:3000/api/track";
        private static bool isLocked = false;

        static async Task Main(string[] args)
        {
            SystemEvents.SessionSwitch += OnSessionSwitch;
            Console.WriteLine("Windows Tracker started in background...");

            while (true)
            {
                if (!isLocked)
                {
                    await TrackActiveApp();
                }
                await Task.Delay(5000); // 5 seconds
            }
        }

        private static void OnSessionSwitch(object sender, SessionSwitchEventArgs e)
        {
            if (e.Reason == SessionSwitchReason.SessionLock)
            {
                isLocked = true;
                Console.WriteLine("Session Locked");
            }
            else if (e.Reason == SessionSwitchReason.SessionUnlock)
            {
                isLocked = false;
                Console.WriteLine("Session Unlocked");
            }
        }

        private static async Task TrackActiveApp()
        {
            try
            {
                IntPtr hWnd = GetForegroundWindow();
                if (hWnd == IntPtr.Zero) return;

                GetWindowThreadProcessId(hWnd, out uint pid);
                Process proc = Process.GetProcessById((int)pid);
                
                string appName = proc.ProcessName;
                string browserUrl = "";

                if (appName.Equals("chrome", StringComparison.OrdinalIgnoreCase) || 
                    appName.Equals("msedge", StringComparison.OrdinalIgnoreCase) || 
                    appName.Equals("firefox", StringComparison.OrdinalIgnoreCase))
                {
                    browserUrl = GetBrowserUrl(hWnd);
                }

                var payload = new
                {
                    appName = appName,
                    url = browserUrl
                };

                string json = JsonSerializer.Serialize(payload);
                var content = new StringContent(json, Encoding.UTF8, "application/json");

                await client.PostAsync(apiUrl, content);
            }
            catch (Exception ex)
            {
                Console.WriteLine("Tracking error: " + ex.Message);
            }
        }

        private static string GetBrowserUrl(IntPtr hWnd)
        {
            try
            {
                AutomationElement elm = AutomationElement.FromHandle(hWnd);
                Condition editCondition = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit);
                AutomationElement editElm = elm.FindFirst(TreeScope.Descendants, editCondition);
                
                if (editElm != null)
                {
                    if (editElm.TryGetCurrentPattern(ValuePattern.Pattern, out object pattern))
                    {
                        ValuePattern valPattern = (ValuePattern)pattern;
                        return valPattern.Current.Value;
                    }
                }
            }
            catch { }
            
            return "";
        }
    }
}
