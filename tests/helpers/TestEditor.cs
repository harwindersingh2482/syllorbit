// A small editor in its own process, used by tests/paste-target.e2e.cjs as "the
// other program" somebody dictates into. It takes one command per line and
// answers with one line. Of the clipboard it only reports a checksum, to show
// that a paste put back whatever was there.
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class TestEditor
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

    static Form form;
    static TextBox first, second, secret;

    static bool Front()
    {
        uint mine = GetCurrentThreadId(), other = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
        bool joined = other != 0 && other != mine && AttachThreadInput(mine, other, true);
        form.Activate(); SetForegroundWindow(form.Handle);
        if (joined) AttachThreadInput(mine, other, false);
        return GetForegroundWindow() == form.Handle;
    }

    // Ctrl+Alt+Shift+F11, only while this window is in front.
    static void Shortcut()
    {
        byte[] keys = { 0x11, 0x12, 0x10, 0x7A };
        foreach (byte key in keys) keybd_event(key, 0, 0, UIntPtr.Zero);
        Array.Reverse(keys);
        foreach (byte key in keys) keybd_event(key, 0, 2, UIntPtr.Zero);
    }

    static string Run(string command)
    {
        switch (command)
        {
            case "front": return Front() ? "yes" : "no";
            case "isfront": return GetForegroundWindow() == form.Handle ? "yes" : "no";
            case "first": first.Focus(); return "ok";
            case "second": second.Focus(); return "ok";
            case "secret": secret.Focus(); return "ok";
            case "press": if (GetForegroundWindow() != form.Handle) return "no"; Shortcut(); return "yes";
            case "clear": first.Clear(); second.Clear(); secret.Clear(); return "ok";
            case "read": return Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(first.Text + "\u0001" + second.Text + "\u0001" + secret.Text));
            case "clipboard": return Clipboard.ContainsText() ? Clipboard.GetText().GetHashCode().ToString() : "other:" + string.Join(",", Clipboard.GetDataObject() == null ? new string[0] : Clipboard.GetDataObject().GetFormats()).GetHashCode();
            default: return "unknown";
        }
    }

    [STAThread]
    static void Main()
    {
        form = new Form { Text = "Syllorbit test editor", Width = 560, Height = 330, StartPosition = FormStartPosition.CenterScreen, TopMost = true };
        first = new TextBox { Multiline = true, Left = 12, Top = 34, Width = 520, Height = 100, Name = "first" };
        second = new TextBox { Multiline = true, Left = 12, Top = 144, Width = 520, Height = 70, Name = "second" };
        secret = new TextBox { UseSystemPasswordChar = true, Left = 12, Top = 226, Width = 520, Name = "secret" };
        form.Controls.Add(new Label { Text = "Automatic test. Please do not type here. It closes by itself.", Left = 12, Top = 10, Width = 520 });
        form.Controls.AddRange(new Control[] { first, second, secret });
        form.Shown += delegate
        {
            Thread reader = new Thread(delegate()
            {
                string line;
                while ((line = Console.ReadLine()) != null) { string command = line; Console.WriteLine((string)form.Invoke(new Func<string>(delegate { return Run(command); }))); Console.Out.Flush(); }
                form.Invoke(new Action(delegate { form.Close(); }));
            });
            reader.IsBackground = true; reader.Start();
        };
        Application.Run(form);
    }
}
