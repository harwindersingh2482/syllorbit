using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

// Holds everything on the clipboard while Syllorbit uses it for a paste, and
// puts it back afterwards: text, formatted text, pictures, copied files and the
// private formats of other programs. Electron can only write a few of these.
// The content stays in this process and is never written out or logged.
//   stdout "kept"      the content is held
//   stdin  "restore"   put it back, then answer "restored"
//   end of stdin       leave the clipboard as it is
internal static class ClipboardKeeper
{
    private const uint GMEM_MOVEABLE = 0x0002;
    private const long LIMIT = 512L * 1024 * 1024;

    [DllImport("user32.dll", SetLastError = true)] private static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("user32.dll")] private static extern bool EmptyClipboard();
    [DllImport("user32.dll")] private static extern uint EnumClipboardFormats(uint format);
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] private static extern IntPtr SetClipboardData(uint format, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClipboardFormatName(uint format, StringBuilder name, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateWindowEx(uint exStyle, string className, string title, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("kernel32.dll")] private static extern UIntPtr GlobalSize(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr memory);

    private static readonly List<KeyValuePair<uint, byte[]>> kept = new List<KeyValuePair<uint, byte[]>>();

    public static int Run()
    {
        // Windows only lets a window own what is on the clipboard.
        IntPtr owner = CreateWindowEx(0, "STATIC", "", 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (owner == IntPtr.Zero || !Open(owner)) return 2;
        try { Keep(); } finally { CloseClipboard(); }
        Console.Out.WriteLine("kept"); Console.Out.Flush();
        if (Console.In.ReadLine() != "restore") return 0;
        if (!Open(owner)) return 3;
        bool complete;
        try { complete = PutBack(); } finally { CloseClipboard(); }
        Console.Out.WriteLine("restored"); Console.Out.Flush();
        return complete ? 0 : 4;
    }

    // Another program may be using the clipboard for a moment.
    private static bool Open(IntPtr owner)
    {
        for (int attempt = 0; attempt < 40; attempt++) { if (OpenClipboard(owner)) return true; Thread.Sleep(25); }
        return false;
    }

    private static void Keep()
    {
        long total = 0;
        for (uint format = EnumClipboardFormats(0); format != 0; format = EnumClipboardFormats(format))
        {
            if (!IsPlainMemory(format)) continue;
            IntPtr memory = GetClipboardData(format);
            if (memory == IntPtr.Zero) continue;
            long size = (long)GlobalSize(memory).ToUInt64();
            if (size <= 0 || total + size > LIMIT) continue;
            IntPtr source = GlobalLock(memory);
            if (source == IntPtr.Zero) continue;
            try { byte[] bytes = new byte[size]; Marshal.Copy(source, bytes, 0, bytes.Length); kept.Add(new KeyValuePair<uint, byte[]>(format, bytes)); total += size; }
            finally { GlobalUnlock(memory); }
        }
    }

    // Drawing handles are left out: Windows makes them again from the picture
    // data. So are the two entries that point at a live object in the program
    // that was copied from, which mean nothing once somebody else owns the data.
    private static bool IsPlainMemory(uint format)
    {
        if (format == 2 || format == 3 || format == 9 || format == 14 || (format >= 0x80 && format <= 0x8E) || (format >= 0x200 && format <= 0x3FF)) return false;
        if (format < 0xC000) return true;
        StringBuilder name = new StringBuilder(256);
        GetClipboardFormatName(format, name, name.Capacity);
        string text = name.ToString();
        return text != "DataObject" && text != "Ole Private Data";
    }

    private static bool PutBack()
    {
        if (!EmptyClipboard()) return false;
        bool complete = true;
        foreach (KeyValuePair<uint, byte[]> item in kept)
        {
            IntPtr memory = GlobalAlloc(GMEM_MOVEABLE, new UIntPtr((ulong)item.Value.Length));
            if (memory == IntPtr.Zero) { complete = false; continue; }
            IntPtr target = GlobalLock(memory);
            if (target == IntPtr.Zero) { GlobalFree(memory); complete = false; continue; }
            Marshal.Copy(item.Value, 0, target, item.Value.Length);
            GlobalUnlock(memory);
            // On success Windows owns the memory.
            if (SetClipboardData(item.Key, memory) == IntPtr.Zero) { GlobalFree(memory); complete = false; }
        }
        return complete;
    }
}
