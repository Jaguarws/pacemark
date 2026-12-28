# The crab outside Claude: one small see-through window that never takes the keyboard. It draws what it is told and says
# where the mouse is. It reads only the size and place of other windows, so the crab can stand on them: no titles, no contents.
$code = @'
using System; using System.Collections.Generic; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging;
using System.Globalization; using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
public class Pet : Form {
  [StructLayout(LayoutKind.Sequential)] struct P { public int X, Y; public P(int x, int y) { X = x; Y = y; } }
  [StructLayout(LayoutKind.Sequential)] struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct Blend { public byte Op, Flags, Alpha, Format; }
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr w, IntPtr d, ref P at, ref P size, IntPtr s, ref P from, int key, ref Blend b, int f);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr w);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr w, IntPtr d);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr d);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr d);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr d, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out R r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out R r, int n);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out int r, int n);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int i);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, int f);
  [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr w);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, int f);

  readonly object gate = new object(); static readonly object mouth = new object(); string next; volatile bool isActive; long watchTill; long beatAt; long saidAt; long downAt; bool wasDown; IntPtr pressed = IntPtr.Zero; string sentHome = ""; bool isWatching { get { return Interlocked.Read(ref watchTill) > Environment.TickCount; } } readonly AutoResetEvent wake = new AutoResetEvent(false); string sent = ""; IntPtr home = IntPtr.Zero; bool isShown;
  static readonly CultureInfo C = CultureInfo.InvariantCulture;
  static void Say(string s) { lock (mouth) { Console.Out.Write(s + "\n"); Console.Out.Flush(); } }
  protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= 0x80000 | 0x80 | 0x8 | 0x08000000; return p; } }
  protected override bool ShowWithoutActivation { get { return true; } }

  public Pet() {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual; Bounds = new Rectangle(-32000, -32000, 8, 8);
    // In step with the screen: once per picture it shows, and asleep while the crab is in the chat.
    var clock = new Thread(() => { SetThreadDpiAwarenessContext(new IntPtr(-4)); while (true) { if (!isActive && !isWatching) { wake.WaitOne(); continue; } if (DwmFlush() != 0) Thread.Sleep(15); Beat(); } }) { IsBackground = true, Priority = ThreadPriority.AboveNormal };
    var looker = new Thread(() => { SetThreadDpiAwarenessContext(new IntPtr(-4)); while (true) { Thread.Sleep(300); if (isActive) Windows(); } }) { IsBackground = true };
    var reader = new Thread(() => {
      string line;
      while ((line = Console.In.ReadLine()) != null) {
        if (line.Length == 0) continue;
        if (line[0] == 'F' || line == "H") { bool isFirst; lock (gate) { isFirst = next == null; next = line; } if (isFirst) BeginInvoke((Action)Show1); }
        else if (line == "watch") { sent = ""; Interlocked.Exchange(ref watchTill, Environment.TickCount + 4000L); wake.Set(); } // where the mouse goes, from before it picks up the crab in the chat
        else if (line == "home") { BeginInvoke((Action)Home); }
      }
      Environment.Exit(0);
    }) { IsBackground = true };
    Shown += (a, b) => { self = Handle; reader.Start(); clock.Start(); looker.Start(); Screens(); Windows();
      // The first picture takes far longer than the next ones: it is drawn now, out of sight.
      try { Draw("F -32000 -32000 90 90|1,1,9,9,#pad|@20,9,9|1,1,9,9,#D97757|@0,0,0|1,1,9,9,#D97757|9,9,0,12,#D97757,aGk="); } catch { }
      System.Runtime.GCSettings.LatencyMode = System.Runtime.GCLatencyMode.SustainedLowLatency; Say("r"); };
  }
  void Home() {
    P p; sent = ""; Beat(); isActive = true; wake.Set(); GetCursorPos(out p); var under = GetAncestor(WindowFromPoint(p), 2);
    if (pressed == IntPtr.Zero) pressed = GetForegroundWindow(); // pressed and let go before anyone looked: pressing brought it to the front
    if (pressed != IntPtr.Zero && pressed != Handle) under = pressed; // a fast hand may be over another window by now
    if (under != Handle) home = under; // its own window: the one from before still holds
    R r; if (home != IntPtr.Zero && GetWindowRect(home, out r)) Say("o " + p.X + " " + p.Y + " " + r.L + " " + r.T + " " + GetDpiForWindow(home) + " " + (r.Rt - r.L) + " " + (r.B - r.T));
    else Say("o " + p.X + " " + p.Y + " 0 0 96");
  }
  IntPtr self;
  void Beat() {
    P p; GetCursorPos(out p);
    // the button that holds things, also with left and right swapped
    var key = GetSystemMetrics(23) != 0 ? 2 : 1;
    var isDown = (GetAsyncKeyState(key) & 0x8000) != 0; 
    // The window the crab was picked up in. Not seen when that happened? Then it is the one in front: pressing brought it there.
    var isFresh = Environment.TickCount - beatAt < 300; beatAt = Environment.TickCount;
    if (isDown && !isActive && !(isFresh && wasDown)) { var on = isFresh ? GetAncestor(WindowFromPoint(p), 2) : GetForegroundWindow(); if (on != self) pressed = on; }
    if (isDown && !isActive) Interlocked.Exchange(ref watchTill, Environment.TickCount + 1000L);
    // A quick hand has let go before the chat asks: it is still that window for a while.
    if (isDown) downAt = Environment.TickCount; else if (!isActive && Environment.TickCount - downAt > 3000) pressed = IntPtr.Zero;
    wasDown = isDown;
    var s = "c " + p.X + " " + p.Y + " " + (isDown ? 1 : 0);
    // also now and then while it keeps still, so that keeping still is told from not looking
    if (s != sent || Environment.TickCount - saidAt > 90) { sent = s; saidAt = Environment.TickCount; Say(s); }
    if (isActive) { Where(); Say("t"); }
  }
  void Where() {
    R h; if (home == IntPtr.Zero) return;
    var s = IsWindowVisible(home) && !IsIconic(home) && GetWindowRect(home, out h) ? "h " + h.L + " " + h.T : "h";
    if (s != sentHome) { sentHome = s; Say(s); }
  }
  void Show1() {
    string f; lock (gate) { f = next; next = null; }
    if (f == null) return;
    if (f == "H") { isShown = false; isActive = false; SetWindowPos(Handle, IntPtr.Zero, -32000, -32000, 0, 0, 0x15); return; }
    try { Draw(f); } catch (Exception e) { Say("e " + e.Message.Replace("\n", " ")); }
    if (!isShown) { isShown = true; SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x13); Say("shown"); }
  }
  void Screens() { var b = new StringBuilder("s"); foreach (var s in Screen.AllScreens) b.Append(" " + s.Bounds.X + "," + s.Bounds.Y + "," + s.Bounds.Width + "," + s.Bounds.Height + "," + s.WorkingArea.Bottom); Say(b.ToString()); }
  void Windows() {
    var b = new StringBuilder("w"); int n = 0;
    EnumWindows((w, l) => {
      if (w == self || !IsWindowVisible(w) || IsIconic(w)) return true;
      int cloaked; if (DwmGetWindowAttribute(w, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      var ex = GetWindowLong(w, -20); if ((ex & 0x20) != 0 || (ex & 0x08000000) != 0) return true;
      R r; if (DwmGetWindowAttribute(w, 9, out r, 16) != 0) return true;
      if (r.Rt - r.L < 120 || r.B - r.T < 60) return true;
      b.Append(" " + r.L + "," + r.T + "," + r.Rt + "," + r.B); return ++n < 60;
    }, IntPtr.Zero);
    Say(b.ToString());
    sentHome = ""; Where();
  }
  void Draw(string line) {
    var parts = line.Split('|'); var a = parts[0].Split(' ');
    int x = int.Parse(a[1]), y = int.Parse(a[2]), w = int.Parse(a[3]), t = int.Parse(a[4]);
    using (var bmp = new Bitmap(w, t, PixelFormat.Format32bppPArgb)) {
      using (var g = Graphics.FromImage(bmp)) {
        var isTurned = false; g.SmoothingMode = SmoothingMode.None; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        for (int i = 1; i < parts.Length; i++) {
          if (parts[i][0] == '@') {
            var v = parts[i].Substring(1).Split(','); float turn = float.Parse(v[0], C); g.ResetTransform(); isTurned = Math.Abs(turn) > 0.5f;
            if (isTurned) { g.TranslateTransform(float.Parse(v[1], C), float.Parse(v[2], C)); g.RotateTransform(turn); g.TranslateTransform(-float.Parse(v[1], C), -float.Parse(v[2], C)); g.SmoothingMode = SmoothingMode.AntiAlias; } else g.SmoothingMode = SmoothingMode.None;
            continue;
          }
          var q = parts[i].Split(','); var c = q[4] == "#pad" ? Color.Black : ColorTranslator.FromHtml(q[4]);
          if (q.Length > 5) {
            using (var f = new Font("Consolas", float.Parse(q[3], C), FontStyle.Bold, GraphicsUnit.Pixel)) {
              var text = Encoding.UTF8.GetString(Convert.FromBase64String(q[5])); var m = g.MeasureString(text, f); float l = float.Parse(q[0], C), u = float.Parse(q[1], C);
              if (q[2] == "1") l -= m.Width;
              using (var k = new SolidBrush(Color.FromArgb(26, 26, 26))) g.FillRectangle(k, l, u, m.Width, m.Height);
              using (var k = new SolidBrush(c)) g.DrawString(text, f, k, l, u);
            }
          } else using (var k = new SolidBrush(q[4] == "#pad" ? Color.FromArgb(1, 0, 0, 0) : c)) {
            float l = float.Parse(q[0], C), u = float.Parse(q[1], C); int x0 = (int)Math.Round(l), y0 = (int)Math.Round(u);
            if (isTurned) g.FillRectangle(k, l - 0.4f, u - 0.4f, float.Parse(q[2], C) + 0.8f, float.Parse(q[3], C) + 0.8f);
            else g.FillRectangle(k, x0, y0, Math.Max(1, (int)Math.Round(l + float.Parse(q[2], C)) - x0), Math.Max(1, (int)Math.Round(u + float.Parse(q[3], C)) - y0));
          }
        }
      }
      var screen = GetDC(IntPtr.Zero); var mem = CreateCompatibleDC(screen); var hb = bmp.GetHbitmap(Color.FromArgb(0)); var was = SelectObject(mem, hb);
      var at = new P(x, y); var size = new P(w, t); var zero = new P(0, 0); var blend = new Blend { Op = 0, Flags = 0, Alpha = 255, Format = 1 };
      UpdateLayeredWindow(Handle, screen, ref at, ref size, mem, ref zero, 0, ref blend, 2);
      SelectObject(mem, was); DeleteObject(hb); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen);
    }
  }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x21) { m.Result = (IntPtr)3; return; } // a click never takes the focus
    if (m.Msg == 0x201 || m.Msg == 0x203) { sent = ""; Say("d"); return; }
    if (m.Msg == 0x200) { Say("m"); return; }
    if (m.Msg == 0x7E) Screens();
    base.WndProc(ref m);
  }
  public static void Go() { SetThreadDpiAwarenessContext(new IntPtr(-4)); Application.Run(new Pet()); }
}
'@
# Building it takes a second, and many on a busy computer: it is kept in ~/.claude/pacemark for the next time.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$hash = -join ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($code)) | Select-Object -First 6 | ForEach-Object { $_.ToString('x2') })
$dir = Join-Path $env:USERPROFILE '.claude\pacemark'
$built = Join-Path $dir "crab-window-$hash.dll"
try {
  if (-not (Test-Path $built)) {
    New-Item -ItemType Directory -Force $dir | Out-Null
    $part = Join-Path $dir "crab-window-$hash.$PID.dll"
    Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition $code -OutputAssembly $part -ErrorAction Stop
    try { [IO.File]::Move($part, $built) } catch { Remove-Item $part -ErrorAction SilentlyContinue } # another chat was first
  }
  Add-Type -Path $built -ErrorAction Stop
} catch {
  Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition $code
}
[Pet]::Go()
