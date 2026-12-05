// Overlays en jeu de TennoPath : trois petites fenêtres toujours au premier plan
// (liste à faire, mission en cours, reliques). Leur contenu vient du serveur local de
// l'application ; elles ne lisent rien dans le jeu et n'y injectent rien.
// Compilé à la volée par PowerShell (Add-Type) : syntaxe C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// Produit, version et éditeur : ajoutés à la compilation depuis package.json (scripts/compile-native.mjs).
[assembly: System.Reflection.AssemblyTitle("TennoPath - overlays en jeu")]

namespace WfOverlay {
  public class Row {
    public string K;
    public int L; // décalage vers la droite (chiffre après le code : P1, C1…)
    public string[] P;
    public string Arg(int i) { return P != null && i < P.Length ? P[i] : ""; }
  }

  public class OvPanel : Form {
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20;
    const int WS_EX_LAYERED = 0x80000;
    const int WS_EX_TOOLWINDOW = 0x80;
    const int WS_EX_NOACTIVATE = 0x08000000;
    const int WS_EX_TOPMOST = 0x8;

    public string PanelName;
    public List<Row> Rows = new List<Row>();
    public bool Locked = false;
    public bool WantVisible = true;
    public bool PosApplied = false;
    public float Sc = 1f;
    App owner;
    Font fH, fT, fS, fM, fG, fK;
    // Couleurs par défaut (thème sombre) ; remplacées par la ligne COL envoyée par l'application.
    Color cAccent = Color.FromArgb(217, 180, 90);
    Color cText = Color.FromArgb(232, 232, 238);
    Color cMuted = Color.FromArgb(154, 163, 181);
    Color cGood = Color.FromArgb(70, 196, 135);
    Color cBar = Color.FromArgb(42, 49, 66);
    Color cLine = Color.FromArgb(52, 60, 80);
    Color cBg1 = Color.FromArgb(14, 17, 24), cBg2 = Color.FromArgb(14, 17, 24);
    Color cFill1 = Color.FromArgb(217, 180, 90), cFill2 = Color.FromArgb(217, 180, 90);
    float bgAngle = 90f, fillAngle = 90f;
    string lastCol = "";

    public OvPanel(App owner, string name, float scale) {
      this.owner = owner;
      PanelName = name;
      Sc = scale;
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      TopMost = true;
      StartPosition = FormStartPosition.Manual;
      BackColor = Color.FromArgb(14, 17, 24);
      DoubleBuffered = true;
      Opacity = 0.88;
      Width = (int)(330 * Sc);
      Height = (int)(60 * Sc);
      Text = "TennoPath - " + name;
      fH = new Font("Segoe UI Semibold", 10.5f);
      fT = new Font("Segoe UI", 9.5f);
      fS = new Font("Segoe UI", 8.5f);
      fM = new Font("Segoe UI Symbol", 9.5f);
      fG = new Font("Segoe UI Semibold", 10f);
      fK = new Font("Segoe UI Semibold", 8f);
      ContextMenuStrip menu = new ContextMenuStrip();
      if (name == "todo") miNext = menu.Items.Add("", null, delegate { owner.Action("next"); });
      miLock = menu.Items.Add("", null, delegate { owner.Action("lock"); });
      miHide = menu.Items.Add("", null, delegate { owner.Action(PanelName); });
      miExit = menu.Items.Add("", null, delegate { owner.Action("exit"); });
      ContextMenuStrip = menu;
      SetLang("fr");
    }

    // Langue des textes propres à la fenêtre (ligne « L|fr » ou « L|en » envoyée par l'application)
    string lang = "";
    ToolStripItem miNext, miLock, miHide, miExit;
    void SetLang(string l) {
      l = l == "en" ? "en" : "fr";
      if (l == lang) return;
      lang = l;
      bool en = l == "en";
      if (miNext != null) miNext.Text = en ? "Next goal (Ctrl+Alt+N)" : "Objectif suivant (Ctrl+Alt+N)";
      miLock.Text = en ? "Lock (Ctrl+Alt+L)" : "Verrouiller (Ctrl+Alt+L)";
      miHide.Text = en ? "Hide this panel" : "Masquer ce panneau";
      miExit.Text = en ? "Close the overlays" : "Fermer les overlays";
    }

    protected override CreateParams CreateParams {
      get {
        CreateParams cp = base.CreateParams;
        cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_LAYERED;
        if (Locked) cp.ExStyle |= WS_EX_TRANSPARENT;
        return cp;
      }
    }

    protected override bool ShowWithoutActivation { get { return true; } }

    protected override void WndProc(ref Message m) {
      if (m.Msg == 0x0312) { owner.OnHotkey(m.WParam.ToInt32()); return; }
      base.WndProc(ref m);
    }

    protected override void OnMouseDown(MouseEventArgs e) {
      base.OnMouseDown(e);
      if (e.Button == MouseButtons.Left && !Locked) {
        ReleaseCapture();
        SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); // déplacement comme une barre de titre
        owner.ReportPos(this);
      }
    }

    public void SetClickThrough(bool on) {
      int ex = GetWindowLong(Handle, GWL_EXSTYLE);
      ex = on ? (ex | WS_EX_TRANSPARENT) : (ex & ~WS_EX_TRANSPARENT);
      SetWindowLong(Handle, GWL_EXSTYLE, ex);
    }

    public void KeepOnTop() {
      SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); // NOSIZE | NOMOVE | NOACTIVATE
    }

    public void Apply(string text) {
      List<Row> rows = new List<Row>();
      foreach (string raw in text.Replace("\r", "").Split('\n')) {
        if (raw.Length == 0) continue;
        int i = raw.IndexOf('|');
        Row r = new Row();
        r.K = i < 0 ? raw : raw.Substring(0, i);
        r.P = i < 0 ? new string[0] : raw.Substring(i + 1).Split('|');
        if (r.K.Length > 1 && char.IsDigit(r.K[r.K.Length - 1])) {
          r.L = r.K[r.K.Length - 1] - '0';
          r.K = r.K.Substring(0, r.K.Length - 1);
        }
        if (r.K == "CFG") { ApplyCfg(r); continue; }
        if (r.K == "L") { SetLang(r.Arg(0)); continue; }
        if (r.K == "COL") { ApplyCol(r, raw); continue; }
        rows.Add(r);
      }
      if (!Locked) {
        Row hint = new Row();
        hint.K = "S";
        hint.P = new string[] { lang == "en" ? "Drag to move · Ctrl+Alt+L: lock (click-through)" : "Glisser pour déplacer · Ctrl+Alt+L : verrouiller (clics traversants)" };
        rows.Add(hint);
      }
      Rows = rows;
      Relayout();
    }

    void ApplyCfg(Row r) {
      if (r.Arg(7) == "1") { owner.Action("quit-local"); return; }
      WantVisible = r.Arg(0) == "1";
      bool lockNow = r.Arg(1) == "1";
      if (lockNow != Locked) { Locked = lockNow; SetClickThrough(Locked); }
      int op;
      if (int.TryParse(r.Arg(2), out op)) {
        double o = Math.Max(0.3, Math.Min(0.98, op / 100.0));
        if (Math.Abs(o - Opacity) > 0.005) { Opacity = o; SetClickThrough(Locked); }
      }
      int x, y;
      if (!PosApplied && int.TryParse(r.Arg(3), out x) && int.TryParse(r.Arg(4), out y) && x > -10000 && y > -10000) {
        Point p = new Point(x, y);
        foreach (Screen s in Screen.AllScreens) {
          if (s.WorkingArea.Contains(new Point(p.X + 20, p.Y + 20))) { Location = p; break; }
        }
      }
      PosApplied = true;
      owner.OnlyInGame = r.Arg(5) != "0";
    }

    static Color Hex(string h, Color def) {
      int v;
      if (h == null || h.Length != 6 || !int.TryParse(h, System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture, out v)) return def;
      return Color.FromArgb(255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
    }

    static float Angle(string s, float def) {
      float a;
      return float.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out a) ? a : def;
    }

    void ApplyCol(Row r, string raw) {
      if (raw == lastCol) return;
      lastCol = raw;
      cBg1 = Hex(r.Arg(0), cBg1); cBg2 = Hex(r.Arg(1), cBg2); bgAngle = Angle(r.Arg(2), bgAngle);
      cAccent = Hex(r.Arg(3), cAccent); cText = Hex(r.Arg(4), cText); cMuted = Hex(r.Arg(5), cMuted);
      cBar = Hex(r.Arg(6), cBar);
      cFill1 = Hex(r.Arg(7), cFill1); cFill2 = Hex(r.Arg(8), cFill2); fillAngle = Angle(r.Arg(9), fillAngle);
      cGood = Hex(r.Arg(10), cGood); cLine = Hex(r.Arg(11), cLine);
      BackColor = cBg1;
      Invalidate();
    }

    // Dégradé : angle CSS (0 = vers le haut, 90 = vers la droite) converti pour GDI+ (0 = vers la droite).
    static void FillGrad(Graphics g, RectangleF area, RectangleF part, Color a, Color b, float cssAngle) {
      if (part.Width <= 0 || part.Height <= 0) return;
      if (a.ToArgb() == b.ToArgb() || area.Width <= 0 || area.Height <= 0) {
        using (Brush br = new SolidBrush(a)) g.FillRectangle(br, part);
        return;
      }
      using (LinearGradientBrush br = new LinearGradientBrush(area, a, b, cssAngle - 90f)) g.FillRectangle(br, part);
    }

    protected override void OnPaintBackground(PaintEventArgs e) {
      RectangleF r = ClientRectangle;
      FillGrad(e.Graphics, r, r, cBg1, cBg2, bgAngle);
    }

    void Relayout() {
      using (Graphics g = CreateGraphics()) {
        int h = Draw(g, false);
        if (Math.Abs(h - Height) > 0) Height = h;
      }
      Invalidate();
    }

    protected override void OnPaint(PaintEventArgs e) {
      Draw(e.Graphics, true);
    }

    int Draw(Graphics g, bool paint) {
      g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
      g.SmoothingMode = SmoothingMode.AntiAlias;
      float pad = 10 * Sc;
      float w = Width - 2 * pad;
      float y = pad;
      StringFormat right = new StringFormat();
      right.Alignment = StringAlignment.Far;
      foreach (Row r in Rows) {
        // Décalage des lignes de détail (matériaux d'un schéma…)
        float x0 = pad + r.L * 12 * Sc;
        float ww = w - r.L * 12 * Sc;
        if (r.K == "H") {
          SizeF s = g.MeasureString(r.Arg(0), fH, (int)w);
          if (paint) using (Brush b = new SolidBrush(cAccent)) g.DrawString(r.Arg(0), fH, b, new RectangleF(pad, y, w, s.Height + 2));
          y += s.Height + 3 * Sc;
        } else if (r.K == "G") {
          // Nom de l'objectif suivi, avancement à droite
          string rt = r.Arg(1);
          SizeF rs = rt.Length > 0 ? g.MeasureString(rt, fS) : new SizeF(0, 0);
          SizeF s = g.MeasureString(r.Arg(0), fG, (int)(ww - rs.Width - 6 * Sc));
          y += 2 * Sc;
          if (paint) {
            using (Brush b = new SolidBrush(cText)) g.DrawString(r.Arg(0), fG, b, new RectangleF(x0, y, ww - rs.Width - 6 * Sc, s.Height + 2));
            if (rt.Length > 0) using (Brush b = new SolidBrush(cMuted)) g.DrawString(rt, fS, b, new RectangleF(x0, y + 2 * Sc, ww, rs.Height + 2), right);
          }
          y += Math.Max(s.Height, rs.Height) + 1 * Sc;
        } else if (r.K == "K") {
          // Intitulé d'une partie (Maîtrise, Quêtes, Schémas…)
          y += 4 * Sc;
          SizeF s = g.MeasureString(r.Arg(0), fK, (int)ww);
          if (paint) using (Brush b = new SolidBrush(cMuted)) g.DrawString(r.Arg(0), fK, b, new RectangleF(x0, y, ww, s.Height + 2));
          y += s.Height;
        } else if (r.K == "B") {
          double v = 0, max = 1;
          double.TryParse(r.Arg(0), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v);
          double.TryParse(r.Arg(1), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out max);
          float frac = max > 0 ? (float)Math.Max(0, Math.Min(1, v / max)) : 0;
          if (paint) {
            RectangleF track = new RectangleF(x0, y, ww, 5 * Sc);
            using (Brush b = new SolidBrush(cBar)) g.FillRectangle(b, track);
            RectangleF done = new RectangleF(x0, y, ww * frac, 5 * Sc);
            if (frac >= 1) { using (Brush b = new SolidBrush(cGood)) g.FillRectangle(b, done); }
            else FillGrad(g, track, done, cFill1, cFill2, fillAngle);
          }
          y += 9 * Sc;
        } else if (r.K == "T" || r.K == "S") {
          Font f = r.K == "T" ? fT : fS;
          SizeF s = g.MeasureString(r.Arg(0), f, (int)ww);
          if (paint) using (Brush b = new SolidBrush(r.K == "T" ? cText : cMuted)) g.DrawString(r.Arg(0), f, b, new RectangleF(x0, y, ww, s.Height + 2));
          y += s.Height + 1 * Sc;
        } else if (r.K == "D") {
          y += 4 * Sc;
          if (paint) using (Pen p = new Pen(cLine, 1)) g.DrawLine(p, pad, y, pad + w, y);
          y += 5 * Sc;
        } else if (r.K == "P") {
          Font fl = r.L > 0 ? fS : fT;
          string rt = r.Arg(3);
          SizeF rs = g.MeasureString(rt, fS);
          SizeF s = g.MeasureString(r.Arg(0), fl, (int)(ww - rs.Width - 6 * Sc));
          if (paint) {
            using (Brush b = new SolidBrush(r.L > 0 ? cMuted : cText)) g.DrawString(r.Arg(0), fl, b, new RectangleF(x0, y, ww - rs.Width - 6 * Sc, s.Height + 2));
            using (Brush b = new SolidBrush(cMuted)) g.DrawString(rt, fS, b, new RectangleF(x0, y + (r.L > 0 ? 0 : 1 * Sc), ww, rs.Height + 2), right);
          }
          y += Math.Max(s.Height, rs.Height) + 1 * Sc;
          double v = 0, max = 1;
          double.TryParse(r.Arg(1), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out v);
          double.TryParse(r.Arg(2), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out max);
          float frac = max > 0 ? (float)Math.Max(0, Math.Min(1, v / max)) : 0;
          float bh = (r.L > 0 ? 4 : 5) * Sc;
          if (paint) {
            using (Brush b = new SolidBrush(cBar)) g.FillRectangle(b, x0, y, ww, bh);
            RectangleF track = new RectangleF(x0, y, ww, bh);
            RectangleF done = new RectangleF(x0, y, ww * frac, bh);
            if (frac >= 1) { using (Brush b = new SolidBrush(cGood)) g.FillRectangle(b, done); }
            else FillGrad(g, track, done, cFill1, cFill2, fillAngle);
          }
          y += bh + (r.L > 0 ? 4 : 5) * Sc;
        } else if (r.K == "R") {
          // Objet d'une récompense de relique ; le meilleur choix est mis en avant (étoile, couleur du titre)
          bool best = r.Arg(0) == "1";
          string rt = r.Arg(2);
          Font fn = best ? fG : fT;
          Font fr = best ? fG : fS;
          SizeF rs = rt.Length > 0 ? g.MeasureString(rt, fr) : new SizeF(0, 0);
          float indent = 16 * Sc;
          SizeF s = g.MeasureString(r.Arg(1), fn, (int)(ww - indent - rs.Width - 4 * Sc));
          if (paint) {
            using (Brush b = new SolidBrush(best ? cAccent : cMuted)) g.DrawString(best ? "★" : "•", fM, b, x0 - 1 * Sc, y);
            using (Brush b = new SolidBrush(best ? cAccent : cText)) g.DrawString(r.Arg(1), fn, b, new RectangleF(x0 + indent, y, ww - indent - rs.Width - 4 * Sc, s.Height + 2));
            if (rt.Length > 0) using (Brush b = new SolidBrush(best ? cText : cMuted)) g.DrawString(rt, fr, b, new RectangleF(x0, y + (best ? 0 : 1 * Sc), ww, rs.Height + 2), right);
          }
          y += Math.Max(s.Height, rs.Height) + 3 * Sc;
        } else if (r.K == "C") {
          bool ok = r.Arg(0) == "1";
          string mark = ok ? "✓" : "○";
          string rt = r.Arg(2);
          SizeF rs = rt.Length > 0 ? g.MeasureString(rt, fS) : new SizeF(0, 0);
          float indent = 16 * Sc;
          SizeF s = g.MeasureString(r.Arg(1), fT, (int)(ww - indent - rs.Width - 4 * Sc));
          if (paint) {
            using (Brush b = new SolidBrush(ok ? cGood : cMuted)) g.DrawString(mark, fM, b, x0 - 1 * Sc, y);
            using (Brush b = new SolidBrush(ok ? cMuted : cText)) g.DrawString(r.Arg(1), fT, b, new RectangleF(x0 + indent, y, ww - indent - rs.Width - 4 * Sc, s.Height + 2));
            if (rt.Length > 0) using (Brush b = new SolidBrush(cMuted)) g.DrawString(rt, fS, b, new RectangleF(x0, y + 1 * Sc, ww, rs.Height + 2), right);
          }
          y += Math.Max(s.Height, rs.Height) + 2 * Sc;
        }
      }
      int h = (int)Math.Ceiling(y + pad);
      if (paint) {
        using (Pen p = new Pen(cLine, 1)) g.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
        using (Brush b = new SolidBrush(Locked ? cLine : cAccent)) g.FillRectangle(b, 0, 0, Width, Math.Max(2, 2 * Sc));
      }
      return Math.Max(h, (int)(30 * Sc));
    }
  }

  public class App {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);

    const uint MOD_ALT = 0x1, MOD_CONTROL = 0x2, MOD_NOREPEAT = 0x4000;

    string url;
    OvPanel todo, mission, relic;
    OvPanel[] All { get { return new OvPanel[] { todo, mission, relic }; } }
    volatile bool stop = false;
    int fails = 0;
    public volatile bool OnlyInGame = true;
    System.Windows.Forms.Timer ui;
    int ownPid = Process.GetCurrentProcess().Id;

    public static void Run(string url) {
      try { SetProcessDPIAware(); } catch { }
      Application.EnableVisualStyles();
      App a = new App();
      a.url = url.TrimEnd('/');
      a.Start();
      Application.Run();
    }

    void Start() {
      float sc;
      using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) sc = g.DpiX / 96f;
      todo = new OvPanel(this, "todo", sc);
      mission = new OvPanel(this, "mission", sc);
      relic = new OvPanel(this, "relic", sc);
      Rectangle wa = Screen.PrimaryScreen.WorkingArea;
      todo.Location = new Point(wa.Right - todo.Width - (int)(24 * sc), wa.Top + (int)(140 * sc));
      mission.Location = new Point(wa.Right - mission.Width - (int)(24 * sc), wa.Top + (int)(460 * sc));
      // À gauche : loin du centre de l'écran, où s'affichent les récompenses des reliques
      relic.Location = new Point(wa.Left + (int)(24 * sc), wa.Top + (int)(180 * sc));
      todo.Show();
      mission.Show();
      IntPtr h = relic.Handle; // affiché seulement autour des écrans de récompenses
      RegisterHotKey(todo.Handle, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.T);
      RegisterHotKey(todo.Handle, 2, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.M);
      RegisterHotKey(todo.Handle, 3, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.L);
      RegisterHotKey(todo.Handle, 4, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.N);
      RegisterHotKey(todo.Handle, 5, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, (uint)Keys.R);
      ui = new System.Windows.Forms.Timer();
      ui.Interval = 1000;
      ui.Tick += delegate { UpdateVisibility(); };
      ui.Start();
      Thread t = new Thread(PollLoop);
      t.IsBackground = true;
      t.Start();
    }

    bool GameForeground(out bool running) {
      running = Process.GetProcessesByName("Warframe.x64").Length > 0;
      uint pid;
      GetWindowThreadProcessId(GetForegroundWindow(), out pid);
      if (pid == ownPid) return true;
      try { return Process.GetProcessById((int)pid).ProcessName == "Warframe.x64"; } catch { return false; }
    }

    void UpdateVisibility() {
      bool running;
      bool fg = GameForeground(out running);
      foreach (OvPanel p in All) {
        bool show = p.WantVisible && p.Rows.Count > 0 && (!OnlyInGame || !running || fg);
        if (show && !p.Visible) p.Show();
        else if (!show && p.Visible) p.Hide();
        if (show) p.KeepOnTop();
      }
    }

    void PollLoop() {
      while (!stop) {
        bool ok = true;
        foreach (OvPanel p in All) {
          try {
            string txt = Get("/api/overlay/panel?name=" + p.PanelName);
            OvPanel pp = p;
            pp.BeginInvoke((MethodInvoker)delegate { pp.Apply(txt); });
          } catch { ok = false; }
        }
        fails = ok ? 0 : fails + 1;
        if (fails >= 20) { Quit(); return; } // application fermée : les overlays se ferment aussi
        Thread.Sleep(1500);
      }
    }

    string Get(string path) {
      using (WebClient wc = new WebClient()) {
        wc.Proxy = null;
        wc.Encoding = Encoding.UTF8;
        return wc.DownloadString(url + path);
      }
    }

    void Post(string path) {
      ThreadPool.QueueUserWorkItem(delegate {
        try {
          using (WebClient wc = new WebClient()) {
            wc.Proxy = null;
            wc.Headers[HttpRequestHeader.ContentType] = "text/plain";
            wc.UploadString(url + path, "POST", "");
          }
        } catch { }
      });
    }

    public void ReportPos(OvPanel p) {
      Post("/api/overlay/pos?panel=" + p.PanelName + "&x=" + p.Left + "&y=" + p.Top);
    }

    public void OnHotkey(int id) {
      if (id == 1) Action("todo");
      else if (id == 2) Action("mission");
      else if (id == 3) Action("lock");
      else if (id == 4) Action("next");
      else if (id == 5) Action("relic");
    }

    public void Action(string what) {
      if (what == "quit-local") { Quit(); return; }
      if (what == "todo") todo.WantVisible = !todo.WantVisible;
      else if (what == "mission") mission.WantVisible = !mission.WantVisible;
      else if (what == "relic") relic.WantVisible = !relic.WantVisible;
      else if (what == "lock") {
        bool l = !todo.Locked;
        foreach (OvPanel p in All) { p.Locked = l; p.SetClickThrough(l); p.Invalidate(); }
      }
      Post("/api/overlay/action?what=" + what);
      if (what == "exit") Quit();
      else UpdateVisibility();
    }

    void Quit() {
      stop = true;
      try {
        todo.BeginInvoke((MethodInvoker)delegate {
          UnregisterHotKey(todo.Handle, 1);
          UnregisterHotKey(todo.Handle, 2);
          UnregisterHotKey(todo.Handle, 3);
          UnregisterHotKey(todo.Handle, 4);
          UnregisterHotKey(todo.Handle, 5);
          Application.Exit();
        });
      } catch { Environment.Exit(0); }
    }
  }

  public static class Program {
    [STAThread]
    public static void Main(string[] args) {
      App.Run(args.Length > 0 ? args[0] : "http://127.0.0.1:4377");
    }
  }
}
