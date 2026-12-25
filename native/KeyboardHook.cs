using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

internal static class KeyboardHook
{
    private const int WH_KEYBOARD_LL = 13;
    private const int HC_ACTION = 0;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const uint VK_CAPITAL = 0x14;
    private const int VK_SHIFT = 0x10;
    private const uint LLKHF_INJECTED = 0x10;
    private const uint KEYEVENTF_KEYUP = 0x02;
    private const uint PM_NOREMOVE = 0x0000;
    private const long MISSED_KEYUP_GRACE_MS = 1500;
    private static readonly HookProc Callback = HookCallback;
    private static IntPtr _hook = IntPtr.Zero;
    private static readonly object GateLock = new object();
    private static readonly CapsLockHoldGate HoldGate = new CapsLockHoldGate();
    private static uint _hookThreadId;
    private static System.Threading.Timer _heartbeat;
    private static readonly object OutputLock = new object();
    private static long _lastShiftDownMs = -10000; // Track when Shift was last pressed

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public UIntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public int ptX;
        public int ptY;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public UIntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit, Size = 40)]
    private struct INPUT
    {
        [FieldOffset(0)] public uint type;
        [FieldOffset(8)] public KEYBDINPUT ki;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc callback, IntPtr module, uint threadId);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string moduleName);
    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG message, IntPtr window, uint min, uint max);
    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref MSG message);
    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref MSG message);
    [DllImport("user32.dll")]
    private static extern short GetKeyState(int virtualKey);
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int virtualKey);
    [DllImport("user32.dll")]
    private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostThreadMessage(uint threadId, uint message, UIntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool PeekMessage(out MSG message, IntPtr window, uint min, uint max, uint remove);
    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, INPUT[] inputs, int size);

    private static bool CapsLockEnabled()
    {
        return (GetKeyState((int)VK_CAPITAL) & 1) != 0;
    }

    private static long MonotonicMilliseconds() { return (long)(Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency); }

    private static bool ShiftPressed()
    {
        // Shift must be physically held AND have been down for at least 80ms
        // before Caps Lock was pressed, to prevent accidental command-toggle
        // from residual Shift state after normal typing.
        bool shiftCurrentlyDown = (GetKeyState(VK_SHIFT) & 0x8000) != 0;
        long shiftHeldMs = MonotonicMilliseconds() - _lastShiftDownMs;
        return shiftCurrentlyDown && shiftHeldMs >= 80;
    }

    private static void RestoreCapsState(bool originalState)
    {
        if (CapsLockEnabled() != originalState)
        {
            keybd_event((byte)VK_CAPITAL, 0, 0, UIntPtr.Zero);
            keybd_event((byte)VK_CAPITAL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        }
    }

    private static void ApplyReleaseAction(CapsLockHoldGate.Action action, bool originalCapsOn)
    {
        if (action == CapsLockHoldGate.Action.StopRecording)
        {
            RestoreCapsState(originalCapsOn);
            WriteEvent("up", true);
        }
    }

    private static void FinishPendingKey()
    {
        lock (GateLock)
        {
            if (!HoldGate.IsTracking) return;
            bool originalCapsOn = HoldGate.OriginalCapsOn;
            bool wasCommand = HoldGate.IsCommand;
            CapsLockHoldGate.Action action = HoldGate.Interrupt(0);
            ApplyReleaseAction(action, originalCapsOn);
            if (wasCommand) RestoreCapsState(originalCapsOn);
        }
    }

    private static void PollHeldKey()
    {
        lock (GateLock)
        {
            if (!HoldGate.IsTracking) return;
            bool keyIsDown = (GetAsyncKeyState((int)VK_CAPITAL) & 0x8000) != 0;
            long now = MonotonicMilliseconds();
            if (HoldGate.ShouldRecoverMissedRelease(keyIsDown, now, MISSED_KEYUP_GRACE_MS))
            {
                bool originalCapsOn = HoldGate.OriginalCapsOn;
                bool wasCommand = HoldGate.IsCommand;
                ApplyReleaseAction(HoldGate.Release(0), originalCapsOn);
                if (wasCommand) RestoreCapsState(originalCapsOn);
                return;
            }
            if (HoldGate.IsActive) WriteEvent("held");
        }
    }

    internal static bool HandleCommand(string command)
    {
        if (command == "audio-mute") { AudioDucker.SetMuted(true); return true; }
        if (command == "audio-restore") { AudioDucker.SetMuted(false); return true; }
        return false;
    }

    private static int RunAudioOnly()
    {
        try
        {
            string command;
            while ((command = Console.ReadLine()) != null)
            {
                if (command == "stop") break;
                HandleCommand(command);
            }
        }
        finally { AudioDucker.Restore(); }
        return 0;
    }

    private static void ReadControlCommands()
    {
        try
        {
            string command;
            while ((command = Console.ReadLine()) != null)
            {
                if (command == "stop") { PostThreadMessage(_hookThreadId, 0x0012, UIntPtr.Zero, IntPtr.Zero); return; }
                HandleCommand(command);
            }
        }
        catch { }
        PostThreadMessage(_hookThreadId, 0x0012, UIntPtr.Zero, IntPtr.Zero);
    }

    internal static void WriteEvent(string type, bool includeCapsState = false)
    {
        lock (OutputLock)
        {
            Console.Out.WriteLine(includeCapsState
                ? "{\"type\":\"" + type + "\",\"capsLockEnabled\":" + (CapsLockEnabled() ? "true" : "false") + "}"
                : "{\"type\":\"" + type + "\"}");
            Console.Out.Flush();
        }
    }

    private static IntPtr HookCallback(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code == HC_ACTION)
        {
            KBDLLHOOKSTRUCT key = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            int message = wParam.ToInt32();
            // Track when Shift key physically goes down (for debounce on command detection)
            if (key.vkCode == (uint)VK_SHIFT && (key.flags & LLKHF_INJECTED) == 0)
            {
                if (message == WM_KEYDOWN || message == WM_SYSKEYDOWN)
                    _lastShiftDownMs = MonotonicMilliseconds();
            }
            if (key.vkCode == VK_CAPITAL && (key.flags & LLKHF_INJECTED) == 0)
            {
                if (message == WM_KEYDOWN || message == WM_SYSKEYDOWN)
                {
                    lock (GateLock)
                    {
                        if (!HoldGate.IsTracking)
                        {
                            bool command = ShiftPressed();
                            CapsLockHoldGate.Action action = HoldGate.Begin(command, CapsLockEnabled(), MonotonicMilliseconds());
                            if (action == CapsLockHoldGate.Action.CommandToggle) WriteEvent("command-toggle");
                            else if (action == CapsLockHoldGate.Action.StartRecording) WriteEvent("down", HoldGate.OriginalCapsOn);
                        }
                        else HoldGate.NotePhysicalKeyDown(MonotonicMilliseconds());
                    }
                    return new IntPtr(1); // Hold detection decides whether this was a shortcut or a normal Caps tap.
                }
                if (message == WM_KEYUP || message == WM_SYSKEYUP)
                {
                    lock (GateLock)
                    {
                        if (HoldGate.IsTracking)
                        {
                            bool originalCapsOn = HoldGate.OriginalCapsOn;
                            bool wasCommand = HoldGate.IsCommand;
                            CapsLockHoldGate.Action action = HoldGate.Release(0);
                            ApplyReleaseAction(action, originalCapsOn);
                            if (wasCommand) RestoreCapsState(originalCapsOn);
                        }
                    }
                    return new IntPtr(1);
                }
            }
        }
        return CallNextHookEx(_hook, code, wParam, lParam);
    }

    private static int SendPasteShortcut()
    {
        const uint INPUT_KEYBOARD = 1;
        const uint KEYUP = 2;
        const ushort VK_CONTROL = 0x11;
        const ushort VK_V = 0x56;
        INPUT[] inputs = new INPUT[4];
        inputs[0].type = INPUT_KEYBOARD; inputs[0].ki.wVk = VK_CONTROL;
        inputs[1].type = INPUT_KEYBOARD; inputs[1].ki.wVk = VK_V;
        inputs[2].type = INPUT_KEYBOARD; inputs[2].ki.wVk = VK_V; inputs[2].ki.dwFlags = KEYUP;
        inputs[3].type = INPUT_KEYBOARD; inputs[3].ki.wVk = VK_CONTROL; inputs[3].ki.dwFlags = KEYUP;
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length)
        {
            Console.Error.WriteLine("SendInput could not deliver the paste shortcut: " + Marshal.GetLastWin32Error());
            return 4;
        }
        return 0;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int maxCount);

    private static bool ModifierPhysicallyDown()
    {
        int[] keys = { 0x10, 0x11, 0x12, 0x14, 0x5B, 0x5C };
        foreach (int key in keys) if ((GetAsyncKeyState(key) & 0x8000) != 0) return true;
        return false;
    }

    // Copies the current selection of the focused application. The caller owns
    // clipboard snapshot/restore; this only waits for the user's own modifier
    // keys (Shift/Caps from the AI shortcut) to be released so the target app
    // receives a clean Ctrl+C instead of Ctrl+Shift+C.
    private static int SendCopyShortcut()
    {
        long deadline = MonotonicMilliseconds() + 1500;
        while (ModifierPhysicallyDown() && MonotonicMilliseconds() < deadline) System.Threading.Thread.Sleep(15);
        const uint INPUT_KEYBOARD = 1;
        const uint KEYUP = 2;
        const ushort VK_CONTROL = 0x11;
        const ushort VK_C = 0x43;
        INPUT[] inputs = new INPUT[4];
        inputs[0].type = INPUT_KEYBOARD; inputs[0].ki.wVk = VK_CONTROL;
        inputs[1].type = INPUT_KEYBOARD; inputs[1].ki.wVk = VK_C;
        inputs[2].type = INPUT_KEYBOARD; inputs[2].ki.wVk = VK_C; inputs[2].ki.dwFlags = KEYUP;
        inputs[3].type = INPUT_KEYBOARD; inputs[3].ki.wVk = VK_CONTROL; inputs[3].ki.dwFlags = KEYUP;
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length)
        {
            Console.Error.WriteLine("SendInput could not deliver the copy shortcut: " + Marshal.GetLastWin32Error());
            return 4;
        }
        return 0;
    }

    // Sends Ctrl+Z to the focused application (used by "Undo AI edit").
    private static int SendUndoShortcut()
    {
        long deadline = MonotonicMilliseconds() + 1500;
        while (ModifierPhysicallyDown() && MonotonicMilliseconds() < deadline) System.Threading.Thread.Sleep(15);
        const uint INPUT_KEYBOARD = 1;
        const uint KEYUP = 2;
        const ushort VK_CONTROL = 0x11;
        const ushort VK_Z = 0x5A;
        INPUT[] inputs = new INPUT[4];
        inputs[0].type = INPUT_KEYBOARD; inputs[0].ki.wVk = VK_CONTROL;
        inputs[1].type = INPUT_KEYBOARD; inputs[1].ki.wVk = VK_Z;
        inputs[2].type = INPUT_KEYBOARD; inputs[2].ki.wVk = VK_Z; inputs[2].ki.dwFlags = KEYUP;
        inputs[3].type = INPUT_KEYBOARD; inputs[3].ki.wVk = VK_CONTROL; inputs[3].ki.dwFlags = KEYUP;
        uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length)
        {
            Console.Error.WriteLine("SendInput could not deliver the undo shortcut: " + Marshal.GetLastWin32Error());
            return 4;
        }
        return 0;
    }

    private static string JsonEscape(string value)
    {
        var builder = new System.Text.StringBuilder();
        foreach (char c in value ?? "")
        {
            if (c == '"' || c == '\\') { builder.Append('\\').Append(c); }
            else if (c < 0x20) { builder.Append("\\u").Append(((int)c).ToString("x4")); }
            else builder.Append(c);
        }
        return builder.ToString();
    }

    // Prints the focused application's process name and window title as one JSON
    // line so the app can pick a writing style for that destination.
    private static int WriteForegroundApplication()
    {
        string processName = "";
        string title = "";
        IntPtr window = GetForegroundWindow();
        if (window != IntPtr.Zero)
        {
            var text = new System.Text.StringBuilder(512);
            if (GetWindowText(window, text, text.Capacity) > 0) title = text.ToString();
            uint processId;
            GetWindowThreadProcessId(window, out processId);
            if (processId != 0)
            {
                try { processName = Process.GetProcessById((int)processId).ProcessName; }
                catch (Exception) { processName = ""; }
            }
        }
        Console.Out.WriteLine("{\"process\":\"" + JsonEscape(processName) + "\",\"title\":\"" + JsonEscape(title) + "\",\"windowId\":\"" + window.ToInt64().ToString() + "\"}");
        Console.Out.Flush();
        return 0;
    }

    public static int Main(string[] args)
    {
        if (args != null && args.Length == 1 && args[0] == "--paste") return SendPasteShortcut();
        if (args != null && args.Length == 1 && args[0] == "--copy") return SendCopyShortcut();
        if (args != null && args.Length == 1 && args[0] == "--keep-clipboard") return ClipboardKeeper.Run();
        if (args != null && args.Length == 1 && args[0] == "--foreground") return WriteForegroundApplication();
        if (args != null && args.Length == 1 && args[0] == "--field") return FocusedContext.WriteField();
        if (args != null && args.Length == 1 && args[0] == "--context") return FocusedContext.Write();
        if (args != null && args.Length == 1 && args[0] == "--undo") return SendUndoShortcut();
        if (args != null && args.Length == 1 && args[0] == "--audio-only") return RunAudioOnly();
        if (args != null && args.Length == 1 && args[0] == "--audio-check") return AudioDucker.CheckEndpoint();
        if (args != null && args.Length == 2 && args[0] == "--mouse") return MouseHook.Run(args[1]);
        _hookThreadId = GetCurrentThreadId();
        MSG initialMessage;
        PeekMessage(out initialMessage, IntPtr.Zero, 0, 0, PM_NOREMOVE);
        _heartbeat = new System.Threading.Timer(_ => PollHeldKey(), null, 250, 250);
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; PostThreadMessage(_hookThreadId, 0x0012, UIntPtr.Zero, IntPtr.Zero); };
        AppDomain.CurrentDomain.ProcessExit += (_, __) => { FinishPendingKey(); AudioDucker.Restore(); };
        System.Threading.Tasks.Task.Run((Action)ReadControlCommands);
        _hook = SetWindowsHookEx(WH_KEYBOARD_LL, Callback, GetModuleHandle(null), 0);
        if (_hook == IntPtr.Zero)
        {
            Console.Error.WriteLine("SetWindowsHookEx failed: " + Marshal.GetLastWin32Error());
            if (_heartbeat != null) _heartbeat.Dispose();
            return 2;
        }
        MSG message;
        int result;
        while ((result = GetMessage(out message, IntPtr.Zero, 0, 0)) > 0)
        {
            TranslateMessage(ref message);
            DispatchMessage(ref message);
        }
        FinishPendingKey();
        AudioDucker.Restore();
        if (_heartbeat != null) _heartbeat.Dispose();
        UnhookWindowsHookEx(_hook);
        return result < 0 ? 3 : 0;
    }
}
