// Syllorbit (by Harvionyx) branded setup.
//
// A single borderless, custom-painted window that replaces the stock Windows
// installer wizard. The real electron-builder NSIS installer is appended to
// this executable as a payload; it is unpacked to a temp folder and run
// silently (/S) while this window shows progress.
//
// Payload layout at the end of the file:
//   [installer bytes][int64 installer length][int64 installed size][8 byte magic]
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HarvionyxSetup
{
    static class Program
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        [STAThread]
        static int Main(string[] args)
        {
            foreach (string arg in args)
            {
                if (string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase))
                    return Installer.RunSilently(null);
            }
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }
    }

    sealed class Payload
    {
        public static readonly byte[] Magic = Encoding.ASCII.GetBytes("HXPAYLD1");
        public long Offset;
        public long Length;
        public long InstalledBytes;

        public static Payload Read(string path)
        {
            using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (stream.Length < 24) throw new InvalidDataException("This setup file is incomplete.");
                stream.Seek(-24, SeekOrigin.End);
                byte[] footer = new byte[24];
                ReadExactly(stream, footer);
                for (int i = 0; i < 8; i++)
                    if (footer[16 + i] != Magic[i]) throw new InvalidDataException("This setup file is damaged. Please download it again.");
                Payload payload = new Payload();
                payload.Length = BitConverter.ToInt64(footer, 0);
                payload.InstalledBytes = BitConverter.ToInt64(footer, 8);
                payload.Offset = stream.Length - 24 - payload.Length;
                if (payload.Length <= 0 || payload.Offset < 0) throw new InvalidDataException("This setup file is damaged. Please download it again.");
                return payload;
            }
        }

        static void ReadExactly(Stream stream, byte[] buffer)
        {
            int read = 0;
            while (read < buffer.Length)
            {
                int n = stream.Read(buffer, read, buffer.Length - read);
                if (n <= 0) throw new EndOfStreamException();
                read += n;
            }
        }
    }

    static class Installer
    {
        public const string ExeName = "Syllorbit.exe";
        // An earlier installation, before the product was renamed, is updated in place.
        public const string LegacyExeName = "Harvionyx Flow.exe";
        public static bool HasApp(string folder) { return File.Exists(Path.Combine(folder, ExeName)) || File.Exists(Path.Combine(folder, LegacyExeName)); }

        // True when an existing copy was installed for all users; it is then
        // updated in place (Windows asks for permission) instead of adding a
        // second per-user copy.
        public static bool AllUsers;

        public static string DefaultInstallDir()
        {
            string found = FindExisting(Registry.LocalMachine);
            if (found != null) { AllUsers = true; return found; }
            found = FindExisting(Registry.CurrentUser);
            if (found != null) return found;
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Syllorbit");
        }

        static string FindExisting(RegistryKey hive)
        {
            try
            {
                using (RegistryKey root = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
                {
                    if (root == null) return null;
                    foreach (string name in root.GetSubKeyNames())
                    {
                        using (RegistryKey key = root.OpenSubKey(name))
                        {
                            if (key == null) continue;
                            string display = key.GetValue("DisplayName") as string;
                            if (display == null || !(display.StartsWith("Syllorbit", StringComparison.OrdinalIgnoreCase) || display.StartsWith("Harvionyx Flow", StringComparison.OrdinalIgnoreCase))) continue;
                            string location = key.GetValue("InstallLocation") as string;
                            if (string.IsNullOrEmpty(location))
                            {
                                // electron-builder leaves InstallLocation empty; use the uninstaller's folder.
                                string uninstall = key.GetValue("UninstallString") as string;
                                if (!string.IsNullOrEmpty(uninstall))
                                {
                                    string exe = uninstall.Trim();
                                    if (exe.StartsWith("\"")) { int end = exe.IndexOf('"', 1); exe = end > 0 ? exe.Substring(1, end - 1) : exe.Trim('"'); }
                                    location = Path.GetDirectoryName(exe);
                                }
                            }
                            if (!string.IsNullOrEmpty(location) && HasApp(location)) return location.TrimEnd('\\');
                        }
                    }
                }
            }
            catch { }
            return null;
        }

        // Unpacks the embedded installer, reporting 0..1 progress.
        public static string Unpack(Payload payload, Action<double> progress)
        {
            string folder = Path.Combine(Path.GetTempPath(), "HarvionyxSetup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            string target = Path.Combine(folder, "SyllorbitInstaller.exe");
            using (FileStream source = new FileStream(Application.ExecutablePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream output = new FileStream(target, FileMode.CreateNew, FileAccess.Write))
            {
                source.Seek(payload.Offset, SeekOrigin.Begin);
                byte[] buffer = new byte[1 << 20];
                long remaining = payload.Length;
                while (remaining > 0)
                {
                    int n = source.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
                    if (n <= 0) throw new EndOfStreamException("The setup file ended early.");
                    output.Write(buffer, 0, n);
                    remaining -= n;
                    if (progress != null) progress(1.0 - (double)remaining / payload.Length);
                }
            }
            return target;
        }

        public static Process Start(string installer, string installDir)
        {
            ProcessStartInfo info = new ProcessStartInfo(installer);
            // NSIS requires /D to be last and unquoted.
            string scope = AllUsers ? "/S /allusers" : "/S /currentuser";
            info.Arguments = installDir == null ? scope : scope + " /D=" + installDir;
            if (AllUsers)
            {
                // Elevate up front so we wait on the process that does the work.
                info.UseShellExecute = true;
                info.Verb = "runas";
            }
            else
            {
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
            }
            return Process.Start(info);
        }

        public static void Cleanup(string installer)
        {
            try { Directory.Delete(Path.GetDirectoryName(installer), true); } catch { }
        }

        public static long FolderSize(string folder)
        {
            long total = 0;
            try
            {
                if (!Directory.Exists(folder)) return 0;
                foreach (string file in Directory.GetFiles(folder, "*", SearchOption.AllDirectories))
                {
                    try { total += new FileInfo(file).Length; } catch { }
                }
            }
            catch { }
            return total;
        }

        public static int RunSilently(string installDir)
        {
            string installer = null;
            try
            {
                installer = Unpack(Payload.Read(Application.ExecutablePath), null);
                Process process = Start(installer, installDir ?? DefaultInstallDir());
                process.WaitForExit();
                return process.ExitCode;
            }
            catch { return 2; }
            finally { if (installer != null) Cleanup(installer); }
        }
    }

    sealed class SetupForm : Form
    {
        const float W = 680f, H = 440f;
        enum Phase { Welcome, Installing, Done, Failed }

        [DllImport("user32.dll")] static extern bool ReleaseCapture();
        [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        static readonly Color Ink = Color.FromArgb(244, 245, 252);
        static readonly Color Muted = Color.FromArgb(168, 173, 204);
        static readonly Color Subtle = Color.FromArgb(118, 124, 158);
        static readonly Color Blue = Color.FromArgb(37, 99, 235);
        static readonly Color Violet = Color.FromArgb(37, 99, 235);
        static readonly Color Pink = Color.FromArgb(59, 130, 246);
        static readonly Color Cyan = Color.FromArgb(96, 165, 250);

        readonly float scale;
        readonly Image logo;
        readonly string version;
        readonly System.Windows.Forms.Timer animation;
        readonly DateTime started = DateTime.Now;
        Phase phase = Phase.Welcome;
        string installDir;
        string hover;
        double progress, shownProgress;
        string status = "";
        string error = "";

        RectangleF primaryButton = new RectangleF(W / 2 - 115, 300, 230, 50);
        RectangleF secondaryLink = new RectangleF(W / 2 - 160, 366, 320, 22);
        RectangleF termsLink = RectangleF.Empty;
        RectangleF closeButton = new RectangleF(W - 46, 12, 32, 32);
        RectangleF minimizeButton = new RectangleF(W - 82, 12, 32, 32);

        public SetupForm()
        {
            Text = "Syllorbit Setup";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            KeyPreview = true;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            using (Graphics g = CreateGraphics()) scale = Math.Max(1f, g.DpiX / 96f);
            ClientSize = new Size((int)Math.Round(W * scale), (int)Math.Round(H * scale));
            logo = LoadImage("HarvionyxSetup.Logo.png");
            version = LoadText("HarvionyxSetup.Version.txt");
            installDir = Installer.DefaultInstallDir();
            Opacity = 0;
            animation = new System.Windows.Forms.Timer();
            animation.Interval = 30;
            animation.Tick += delegate
            {
                if (Opacity < 1) Opacity = Math.Min(1, Opacity + 0.09);
                if (phase == Phase.Installing || phase == Phase.Done) shownProgress += (progress - shownProgress) * 0.12;
                Invalidate();
            };
            animation.Start();
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
                return cp;
            }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            using (GraphicsPath path = Rounded(new RectangleF(0, 0, ClientSize.Width, ClientSize.Height), 18 * scale))
                Region = new Region(path);
        }

        static Image LoadImage(string name)
        {
            Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
            return stream == null ? null : Image.FromStream(stream);
        }

        static string LoadText(string name)
        {
            Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
            if (stream == null) return "";
            using (StreamReader reader = new StreamReader(stream)) return reader.ReadToEnd().Trim();
        }

        float Seconds { get { return (float)(DateTime.Now - started).TotalSeconds; } }

        // ---------------------------------------------------------------- paint
        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = TextRenderingHint.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.ScaleTransform(scale, scale);
            float t = Seconds;

            RectangleF all = new RectangleF(0, 0, W, H);
            using (LinearGradientBrush bg = new LinearGradientBrush(all, Color.FromArgb(10, 11, 14), Color.FromArgb(17, 20, 28), 60f))
                g.FillRectangle(bg, all);
            Glow(g, 560 + 30 * (float)Math.Sin(t * 0.5), 40 + 20 * (float)Math.Cos(t * 0.4), 360, Color.FromArgb(46, Violet));
            Glow(g, 90 + 25 * (float)Math.Cos(t * 0.45), 420, 340, Color.FromArgb(26, Cyan));
            Glow(g, 340, 210 + 10 * (float)Math.Sin(t * 0.7), 300, Color.FromArgb(14, Pink));
            DrawDots(g);
            using (Pen edge = new Pen(Color.FromArgb(60, 160, 170, 230), 1f))
            using (GraphicsPath border = Rounded(new RectangleF(0.5f, 0.5f, W - 1, H - 1), 18))
                g.DrawPath(edge, border);

            DrawWindowButtons(g);
            DrawLogo(g, t);

            using (Font title = new Font("Segoe UI", 30, FontStyle.Bold, GraphicsUnit.Pixel))
                GradientText(g, "Syllorbit", title, new RectangleF(0, 150, W, 44));

            if (phase == Phase.Welcome) DrawWelcome(g, t);
            else if (phase == Phase.Installing) DrawInstalling(g, t);
            else if (phase == Phase.Done) DrawDone(g, t);
            else DrawFailed(g, t);

            using (Font small = new Font("Segoe UI", 11, FontStyle.Regular, GraphicsUnit.Pixel))
            using (SolidBrush subtle = new SolidBrush(Subtle))
            {
                g.DrawString(version.Length > 0 ? "by Harvionyx  ·  Version " + version : "by Harvionyx", small, subtle, 22, H - 30);
                StringFormat right = new StringFormat(); right.Alignment = StringAlignment.Far;
                g.DrawString(Installer.AllUsers ? "Updates the copy for all users  ·  Windows will ask for permission" : "Just for you  ·  no admin rights needed", small, subtle, new RectangleF(0, H - 30, W - 22, 18), right);
            }
        }

        void DrawWelcome(Graphics g, float t)
        {
            CenterText(g, "Speak naturally. Your words appear in any app.", 15, FontStyle.Regular, Muted, 198);
            string[] chips = { "Hold Caps Lock to talk", "Private on-device Whisper", "Learns your words" };
            using (Font font = new Font("Segoe UI", 12, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                float[] widths = new float[chips.Length];
                float total = 0;
                for (int i = 0; i < chips.Length; i++) { widths[i] = g.MeasureString(chips[i], font).Width + 30; total += widths[i]; }
                total += 10 * (chips.Length - 1);
                float x = (W - total) / 2;
                Color[] dots = { Blue, Cyan, Pink };
                for (int i = 0; i < chips.Length; i++)
                {
                    RectangleF chip = new RectangleF(x, 240, widths[i], 30);
                    using (GraphicsPath path = Rounded(chip, 15))
                    using (SolidBrush fill = new SolidBrush(Color.FromArgb(28, 255, 255, 255)))
                    using (Pen pen = new Pen(Color.FromArgb(50, 190, 195, 240)))
                    {
                        g.FillPath(fill, path);
                        g.DrawPath(pen, path);
                    }
                    using (SolidBrush dot = new SolidBrush(dots[i])) g.FillEllipse(dot, chip.X + 11, chip.Y + 12, 6, 6);
                    using (SolidBrush ink = new SolidBrush(Ink)) g.DrawString(chips[i], font, ink, chip.X + 21, chip.Y + 7);
                    x += widths[i] + 10;
                }
            }
            GradientButton(g, primaryButton, "Install", t);
            string where = Shorten(installDir, 44);
            using (Font font = new Font("Segoe UI", 12, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                SizeF a = g.MeasureString("Installs to " + where + "   ", font);
                SizeF b = g.MeasureString("Change", font);
                float x = (W - a.Width - b.Width) / 2;
                using (SolidBrush muted = new SolidBrush(Subtle)) g.DrawString("Installs to " + where + "   ", font, muted, x, 368);
                secondaryLink = new RectangleF(x + a.Width - 4, 366, b.Width + 8, 22);
                using (SolidBrush link = new SolidBrush(hover == "secondary" ? Color.White : Color.FromArgb(170, 160, 255)))
                using (Font u = new Font(font, hover == "secondary" ? FontStyle.Underline : FontStyle.Regular))
                    g.DrawString("Change", u, link, x + a.Width, 368);
            }
            DrawTerms(g);
        }

        // Intel and NVIDIA ask that people accept the terms for their files.
        void DrawTerms(Graphics g)
        {
            const string text = "By installing you accept the terms of the parts made by others.  ";
            using (Font font = new Font("Segoe UI", 11, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font u = new Font(font, hover == "terms" ? FontStyle.Underline : FontStyle.Regular))
            using (SolidBrush subtle = new SolidBrush(Subtle))
            using (SolidBrush link = new SolidBrush(hover == "terms" ? Color.White : Color.FromArgb(170, 160, 255)))
            {
                SizeF a = g.MeasureString(text, font), b = g.MeasureString("Read them", font);
                float x = (W - a.Width - b.Width) / 2;
                g.DrawString(text, font, subtle, x, 389);
                termsLink = new RectangleF(x + a.Width - 4, 387, b.Width + 8, 19);
                g.DrawString("Read them", u, link, x + a.Width, 389);
            }
        }

        void DrawInstalling(Graphics g, float t)
        {
            CenterText(g, status, 15, FontStyle.Regular, Muted, 206);
            RectangleF track = new RectangleF(130, 262, W - 260, 10);
            using (GraphicsPath path = Rounded(track, 5))
            using (SolidBrush fill = new SolidBrush(Color.FromArgb(36, 255, 255, 255)))
                g.FillPath(fill, path);
            float width = Math.Max(10, (float)(track.Width * Math.Min(1, shownProgress)));
            RectangleF bar = new RectangleF(track.X, track.Y, width, track.Height);
            using (GraphicsPath path = Rounded(bar, 5))
            {
                using (LinearGradientBrush brush = Gradient(new RectangleF(track.X, track.Y, track.Width, track.Height)))
                    g.FillPath(brush, path);
                // Moving highlight so the bar always feels alive.
                float sweep = track.X + ((t * 180) % (track.Width + 120)) - 60;
                Region old = g.Clip;
                g.SetClip(path, CombineMode.Intersect);
                RectangleF shine = new RectangleF(sweep, track.Y, 60, track.Height);
                using (LinearGradientBrush light = new LinearGradientBrush(new RectangleF(shine.X - 1, shine.Y, shine.Width + 2, shine.Height), Color.FromArgb(0, 255, 255, 255), Color.FromArgb(0, 255, 255, 255), 0f))
                {
                    ColorBlend blend = new ColorBlend();
                    blend.Colors = new Color[] { Color.FromArgb(0, 255, 255, 255), Color.FromArgb(150, 255, 255, 255), Color.FromArgb(0, 255, 255, 255) };
                    blend.Positions = new float[] { 0f, 0.5f, 1f };
                    light.InterpolationColors = blend;
                    g.FillRectangle(light, shine);
                }
                g.Clip = old;
            }
            Glow(g, bar.Right, bar.Y + 5, 40, Color.FromArgb(120, Violet));
            CenterText(g, ((int)Math.Round(Math.Min(1, shownProgress) * 100)).ToString() + "%", 13, FontStyle.Bold, Ink, 284);
            CenterText(g, "This takes about a minute. You can keep working.", 12, FontStyle.Regular, Subtle, 340);
        }

        void DrawDone(Graphics g, float t)
        {
            CenterText(g, "You're all set. Syllorbit is installed.", 15, FontStyle.Regular, Ink, 198);
            CenterText(g, "Click any text box, hold Caps Lock and speak. Look for the glowing", 12, FontStyle.Regular, Muted, 236);
            CenterText(g, "pill at the bottom of your screen to start with the mouse.", 12, FontStyle.Regular, Muted, 254);
            GradientButton(g, primaryButton, "Open Syllorbit", t);
            LinkText(g, "Close", 368);
        }

        void DrawFailed(Graphics g, float t)
        {
            CenterText(g, "Setup could not finish", 16, FontStyle.Bold, Color.FromArgb(255, 140, 160), 200);
            using (Font font = new Font("Segoe UI", 12, FontStyle.Regular, GraphicsUnit.Pixel))
            using (SolidBrush muted = new SolidBrush(Muted))
            {
                StringFormat center = new StringFormat(); center.Alignment = StringAlignment.Center;
                g.DrawString(error, font, muted, new RectangleF(90, 230, W - 180, 60), center);
            }
            GradientButton(g, primaryButton, "Try again", t);
            LinkText(g, "Close", 368);
        }

        void LinkText(Graphics g, string text, float y)
        {
            using (Font font = new Font("Segoe UI", 12, hover == "secondary" ? FontStyle.Underline : FontStyle.Regular, GraphicsUnit.Pixel))
            {
                SizeF size = g.MeasureString(text, font);
                secondaryLink = new RectangleF((W - size.Width) / 2 - 6, y - 2, size.Width + 12, 22);
                using (SolidBrush brush = new SolidBrush(hover == "secondary" ? Color.White : Muted))
                    g.DrawString(text, font, brush, (W - size.Width) / 2, y);
            }
        }

        void DrawLogo(Graphics g, float t)
        {
            float cx = W / 2, cy = 96;
            Glow(g, cx, cy, 120 + 8 * (float)Math.Sin(t * 1.6), Color.FromArgb(120, Violet));
            // Rotating gradient ring.
            RectangleF ring = new RectangleF(cx - 50, cy - 50, 100, 100);
            using (Pen pen = new Pen(Gradient(ring), 2.2f))
            {
                float start = (t * 90) % 360;
                g.DrawArc(pen, ring, start, 250);
            }
            using (Pen faint = new Pen(Color.FromArgb(40, 200, 205, 255), 1f)) g.DrawEllipse(faint, ring);
            if (logo != null) g.DrawImage(logo, new RectangleF(cx - 38, cy - 38, 76, 76));
        }

        void DrawWindowButtons(Graphics g)
        {
            bool canClose = phase != Phase.Installing;
            DrawGlyphButton(g, minimizeButton, "minimize", true);
            DrawGlyphButton(g, closeButton, "close", canClose);
        }

        void DrawGlyphButton(Graphics g, RectangleF rect, string name, bool enabled)
        {
            if (hover == name && enabled)
                using (GraphicsPath path = Rounded(rect, 8))
                using (SolidBrush fill = new SolidBrush(name == "close" ? Color.FromArgb(200, 220, 60, 90) : Color.FromArgb(40, 255, 255, 255)))
                    g.FillPath(fill, path);
            using (Pen pen = new Pen(enabled ? Color.FromArgb(220, Ink) : Color.FromArgb(70, Ink), 1.4f))
            {
                float cx = rect.X + rect.Width / 2, cy = rect.Y + rect.Height / 2;
                if (name == "close") { g.DrawLine(pen, cx - 5, cy - 5, cx + 5, cy + 5); g.DrawLine(pen, cx + 5, cy - 5, cx - 5, cy + 5); }
                else g.DrawLine(pen, cx - 5, cy, cx + 5, cy);
            }
        }

        void GradientButton(Graphics g, RectangleF rect, string text, float t)
        {
            bool hot = hover == "primary";
            // Soft glow under the button.
            for (int i = 4; i >= 1; i--)
            {
                RectangleF halo = RectangleF.Inflate(rect, i * 3, i * 3);
                halo.Offset(0, 4);
                using (GraphicsPath path = Rounded(halo, halo.Height / 2))
                using (SolidBrush brush = new SolidBrush(Color.FromArgb((hot ? 22 : 14), Violet)))
                    g.FillPath(brush, path);
            }
            using (GraphicsPath path = Rounded(rect, rect.Height / 2))
            {
                using (LinearGradientBrush brush = Gradient(new RectangleF(rect.X - (hot ? 40 : 0), rect.Y, rect.Width + 40, rect.Height)))
                    g.FillPath(brush, path);
                using (LinearGradientBrush shine = new LinearGradientBrush(rect, Color.FromArgb(hot ? 70 : 45, 255, 255, 255), Color.FromArgb(0, 255, 255, 255), 90f))
                    g.FillPath(shine, path);
                using (Pen edge = new Pen(Color.FromArgb(90, 255, 255, 255), 1f)) g.DrawPath(edge, path);
            }
            using (Font font = new Font("Segoe UI", 16, FontStyle.Bold, GraphicsUnit.Pixel))
            using (SolidBrush white = new SolidBrush(Color.White))
            {
                StringFormat center = new StringFormat(); center.Alignment = StringAlignment.Center; center.LineAlignment = StringAlignment.Center;
                g.DrawString(text, font, white, rect, center);
            }
        }

        void CenterText(Graphics g, string text, float size, FontStyle style, Color color, float y)
        {
            using (Font font = new Font("Segoe UI", size, style, GraphicsUnit.Pixel))
            using (SolidBrush brush = new SolidBrush(color))
            {
                StringFormat center = new StringFormat(); center.Alignment = StringAlignment.Center;
                g.DrawString(text, font, brush, new RectangleF(20, y, W - 40, size * 2), center);
            }
        }

        static void GradientText(Graphics g, string text, Font font, RectangleF rect)
        {
            StringFormat center = new StringFormat(); center.Alignment = StringAlignment.Center;
            using (GraphicsPath path = new GraphicsPath())
            {
                path.AddString(text, font.FontFamily, (int)font.Style, font.Size, rect, center);
                RectangleF bounds = path.GetBounds();
                using (LinearGradientBrush brush = new LinearGradientBrush(RectangleF.Inflate(bounds, 2, 2), Color.White, Color.FromArgb(190, 180, 255), 0f))
                {
                    ColorBlend blend = new ColorBlend();
                    blend.Colors = new Color[] { Color.FromArgb(255, 255, 255), Color.FromArgb(214, 205, 255), Color.FromArgb(160, 225, 255) };
                    blend.Positions = new float[] { 0f, 0.55f, 1f };
                    brush.InterpolationColors = blend;
                    g.FillPath(brush, path);
                }
            }
        }

        static LinearGradientBrush Gradient(RectangleF rect)
        {
            LinearGradientBrush brush = new LinearGradientBrush(new RectangleF(rect.X - 1, rect.Y, rect.Width + 2, Math.Max(1, rect.Height)), Blue, Cyan, 0f);
            ColorBlend blend = new ColorBlend();
            blend.Colors = new Color[] { Blue, Violet, Pink, Cyan };
            blend.Positions = new float[] { 0f, 0.4f, 0.72f, 1f };
            brush.InterpolationColors = blend;
            return brush;
        }

        static void Glow(Graphics g, float cx, float cy, float radius, Color color)
        {
            using (GraphicsPath path = new GraphicsPath())
            {
                path.AddEllipse(cx - radius, cy - radius, radius * 2, radius * 2);
                using (PathGradientBrush brush = new PathGradientBrush(path))
                {
                    brush.CenterColor = color;
                    brush.SurroundColors = new Color[] { Color.FromArgb(0, color) };
                    g.FillPath(brush, path);
                }
            }
        }

        static void DrawDots(Graphics g)
        {
            using (SolidBrush dot = new SolidBrush(Color.FromArgb(14, 255, 255, 255)))
                for (float y = 14; y < H * 0.6f; y += 22)
                    for (float x = 14; x < W; x += 22)
                        g.FillRectangle(dot, x, y, 1.2f, 1.2f);
        }

        static GraphicsPath Rounded(RectangleF r, float radius)
        {
            float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
            GraphicsPath path = new GraphicsPath();
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        static string Shorten(string path, int max)
        {
            if (path == null || path.Length <= max) return path;
            return path.Substring(0, 14) + "…" + path.Substring(path.Length - (max - 15));
        }

        // ---------------------------------------------------------------- input
        string HitTest(Point location)
        {
            PointF p = new PointF(location.X / scale, location.Y / scale);
            if (closeButton.Contains(p)) return "close";
            if (minimizeButton.Contains(p)) return "minimize";
            if (phase != Phase.Installing && primaryButton.Contains(p)) return "primary";
            if (phase == Phase.Welcome && termsLink.Contains(p)) return "terms";
            if (phase != Phase.Installing && secondaryLink.Contains(p)) return "secondary";
            return null;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            string next = HitTest(e.Location);
            if (next == "close" && phase == Phase.Installing) next = null;
            if (next != hover) { hover = next; Cursor = next == null ? Cursors.Default : Cursors.Hand; Invalidate(); }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            hover = null; Cursor = Cursors.Default; Invalidate();
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left && HitTest(e.Location) == null)
            {
                ReleaseCapture();
                SendMessage(Handle, 0xA1, 2, 0); // drag the window by its body
            }
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (e.Button != MouseButtons.Left) return;
            string hit = HitTest(e.Location);
            if (hit == "close") { if (phase != Phase.Installing) Close(); }
            else if (hit == "minimize") WindowState = FormWindowState.Minimized;
            else if (hit == "primary") Primary();
            else if (hit == "secondary") Secondary();
            else if (hit == "terms") ShowTerms();
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == Keys.Enter && phase != Phase.Installing) { Primary(); return true; }
            if (keyData == Keys.Escape && phase != Phase.Installing) { Close(); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (phase == Phase.Installing && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; return; }
            base.OnFormClosing(e);
        }

        void Primary()
        {
            if (phase == Phase.Welcome || phase == Phase.Failed) BeginInstall();
            else if (phase == Phase.Done)
            {
                try
                {
                    ProcessStartInfo info = new ProcessStartInfo(Path.Combine(installDir, Installer.ExeName));
                    info.UseShellExecute = true;
                    info.WorkingDirectory = installDir;
                    Process.Start(info);
                }
                catch { }
                Close();
            }
        }

        void ShowTerms()
        {
            try
            {
                string tag = version.Length > 0 ? "v" + version : "main";
                ProcessStartInfo info = new ProcessStartInfo("https://github.com/harwindersingh2482/syllorbit/blob/" + tag + "/THIRD_PARTY_NOTICES.md");
                info.UseShellExecute = true;
                Process.Start(info);
            }
            catch { }
        }

        void Secondary()
        {
            if (phase == Phase.Welcome)
            {
                using (FolderBrowserDialog dialog = new FolderBrowserDialog())
                {
                    dialog.Description = "Choose where to install Syllorbit";
                    dialog.ShowNewFolderButton = true;
                    if (dialog.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(dialog.SelectedPath))
                    {
                        string chosen = dialog.SelectedPath.TrimEnd('\\');
                        string leaf = Path.GetFileName(chosen);
                        if (!string.Equals(leaf, "Syllorbit", StringComparison.OrdinalIgnoreCase) && !string.Equals(leaf, "Harvionyx Flow", StringComparison.OrdinalIgnoreCase) && !string.Equals(leaf, "harvionyx-flow", StringComparison.OrdinalIgnoreCase))
                            chosen = Path.Combine(chosen, "Syllorbit");
                        installDir = chosen;
                        Invalidate();
                    }
                }
            }
            else Close();
        }

        // ---------------------------------------------------------------- install
        void BeginInstall()
        {
            phase = Phase.Installing;
            progress = 0; shownProgress = 0;
            status = "Preparing…";
            hover = null; Cursor = Cursors.Default;
            string target = installDir;
            Thread worker = new Thread(delegate () { InstallWorker(target); });
            worker.IsBackground = true;
            worker.Start();
        }

        void Report(double value, string text)
        {
            if (IsDisposed) return;
            try { BeginInvoke((MethodInvoker)delegate { progress = Math.Max(progress, value); if (text != null) status = text; }); } catch { }
        }

        void InstallWorker(string target)
        {
            string installer = null;
            try
            {
                Payload payload = Payload.Read(Application.ExecutablePath);
                Report(0.01, "Unpacking Syllorbit…");
                installer = Installer.Unpack(payload, delegate (double p) { Report(p * 0.12, null); });
                Report(0.12, Installer.AllUsers ? "Waiting for Windows permission…" : "Installing the app…");
                bool updating = Installer.HasApp(target);
                Process process;
                try { process = Installer.Start(installer, target); }
                catch (System.ComponentModel.Win32Exception) { throw new Exception("Windows permission was not given, so nothing was changed. Click Try again and choose Yes."); }
                DateTime begin = DateTime.Now;
                long expected = Math.Max(1, payload.InstalledBytes);
                while (!process.WaitForExit(250))
                {
                    // The folder size only means something for a fresh install.
                    double bySize = updating ? 0 : Math.Min(1, (double)Installer.FolderSize(target) / expected);
                    double byTime = Math.Min(1, (DateTime.Now - begin).TotalSeconds / 45.0);
                    double share = Math.Max(bySize, byTime * 0.85);
                    string text = share < 0.45 ? "Installing the app…" : share < 0.8 ? "Adding the speech engine…" : "Creating shortcuts…";
                    Report(0.12 + 0.84 * Math.Min(0.98, share), text);
                }
                if (process.ExitCode != 0) throw new Exception("The installer stopped with code " + process.ExitCode + ". Close Syllorbit if it is running, then try again.");
                if (!File.Exists(Path.Combine(target, Installer.ExeName))) throw new Exception("The app files were not found after installing. Please try again or choose another folder.");
                Report(1, "Done");
                BeginInvoke((MethodInvoker)delegate { phase = Phase.Done; progress = 1; });
            }
            catch (Exception exc)
            {
                string message = exc.Message;
                try { BeginInvoke((MethodInvoker)delegate { error = message; phase = Phase.Failed; }); } catch { }
            }
            finally
            {
                if (installer != null) Installer.Cleanup(installer);
            }
        }
    }
}
