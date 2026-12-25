using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Automation.Text;

// Reads the text of the focused edit field with Windows UI Automation so the
// app can use names and identifiers on screen as local recognition hints.
// Password fields are never read. Output: one JSON line with process, title,
// control type and up to 4000 characters of text near the caret.
internal static class FocusedContext
{
    private const int MaxChars = 4000;

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int count);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    // Windows ignores typing sent to a window with more rights than this app.
    // Being refused that window's token is how it shows; nothing is bypassed.
    private static bool IsMorePrivileged(IntPtr window)
    {
        uint processId;
        GetWindowThreadProcessId(window, out processId);
        if (processId == 0) return false;
        IntPtr process = OpenProcess(0x1000, false, processId);
        if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
        try
        {
            IntPtr token;
            if (OpenProcessToken(process, 0x0008, out token)) { CloseHandle(token); return false; }
            return Marshal.GetLastWin32Error() == 5;
        }
        finally { CloseHandle(process); }
    }

    private static string Escape(string value)
    {
        var builder = new System.Text.StringBuilder();
        foreach (char c in value ?? "")
        {
            if (c == '"' || c == '\\') { builder.Append('\\').Append(c); }
            // Non-ASCII is written as \uXXXX so text survives any console code page.
            else if (c < 0x20 || c > 0x7e) { builder.Append("\\u").Append(((int)c).ToString("x4")); }
            else builder.Append(c);
        }
        return builder.ToString();
    }

    private static string Tail(string value)
    {
        if (value == null) return "";
        if (value.Length <= MaxChars) return value;
        return value.Substring(value.Length - MaxChars);
    }

    private static string ReadText(AutomationElement element)
    {
        object pattern;
        try
        {
            if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
            {
                TextPattern text = (TextPattern)pattern;
                string all = text.DocumentRange.GetText(200000);
                if (!string.IsNullOrEmpty(all)) return Tail(all);
            }
        }
        catch (Exception) { }
        try
        {
            if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
            {
                string value = ((ValuePattern)pattern).Current.Value;
                if (!string.IsNullOrEmpty(value)) return Tail(value);
            }
        }
        catch (Exception) { }
        return "";
    }

    // Inspect capabilities without reading field contents, labels or values.
    public static int WriteField()
    {
        IntPtr window = GetForegroundWindow();
        string field = "unknown", control = "", id = "", selection = "unknown";
        bool sensitive = false, inspected = false;
        try
        {
            AutomationElement element = AutomationElement.FocusedElement;
            if (element != null)
            {
                sensitive = element.Current.IsPassword;
                inspected = true;
                if (!sensitive)
                {
                    control = element.Current.ControlType.ProgrammaticName.Replace("ControlType.", "");
                    id = string.Join(".", Array.ConvertAll(element.GetRuntimeId(), n => n.ToString()));
                    object pattern;
                    if (element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
                        field = ((ValuePattern)pattern).Current.IsReadOnly ? "readonly" : "editable";
                    if (element.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                    {
                        TextPatternRange[] ranges = ((TextPattern)pattern).GetSelection();
                        if (ranges.Length == 1)
                        {
                            TextPatternRange range = ranges[0];
                            selection = range.CompareEndpoints(TextPatternRangeEndpoint.Start, range, TextPatternRangeEndpoint.End) == 0 ? "empty" : "selected";
                            object readOnly = range.GetAttributeValue(TextPattern.IsReadOnlyAttribute);
                            if (readOnly is bool && ((bool)readOnly || field == "unknown"))
                                field = (bool)readOnly ? "readonly" : "editable";
                        }
                    }
                    if (!element.Current.IsEnabled || !element.Current.HasKeyboardFocus)
                        field = "readonly";
                }
            }
        }
        catch (Exception) { field = "unknown"; }
        if (sensitive) field = "sensitive";
        Console.Out.WriteLine("{\"windowId\":\"" + window.ToInt64().ToString() +
            "\",\"inspected\":" + (inspected ? "true" : "false") + ",\"field\":\"" + field + "\",\"control\":\"" + Escape(control) +
            "\",\"fieldId\":\"" + Escape(id) + "\",\"selection\":\"" + selection +
            "\",\"elevated\":" + (IsMorePrivileged(window) ? "true" : "false") + "}");
        return 0;
    }

    public static int Write()
    {
        string processName = "";
        string title = "";
        string controlType = "";
        string text = "";
        bool password = false;
        IntPtr window = GetForegroundWindow();
        if (window != IntPtr.Zero)
        {
            var buffer = new System.Text.StringBuilder(512);
            if (GetWindowText(window, buffer, buffer.Capacity) > 0) title = buffer.ToString();
            uint processId;
            GetWindowThreadProcessId(window, out processId);
            if (processId != 0)
            {
                try { processName = Process.GetProcessById((int)processId).ProcessName; }
                catch (Exception) { processName = ""; }
            }
        }
        try
        {
            AutomationElement focused = AutomationElement.FocusedElement;
            if (focused != null)
            {
                password = focused.Current.IsPassword;
                ControlType type = focused.Current.ControlType;
                controlType = type == null ? "" : type.ProgrammaticName.Replace("ControlType.", "");
                if (!password) text = ReadText(focused);
            }
        }
        catch (Exception) { text = ""; }
        Console.Out.WriteLine("{\"process\":\"" + Escape(processName) + "\",\"title\":\"" + Escape(title) + "\",\"control\":\"" + Escape(controlType) + "\",\"password\":" + (password ? "true" : "false") + ",\"text\":\"" + Escape(text) + "\"}");
        Console.Out.Flush();
        return 0;
    }
}
