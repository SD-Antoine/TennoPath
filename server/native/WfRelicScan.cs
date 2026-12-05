// Lecture de l'écran des récompenses des reliques (mode « lecture d'écran » de TennoPath).
// Capture uniquement la zone des récompenses de la fenêtre de Warframe, la lit avec la
// reconnaissance de texte de Windows (Windows.Media.Ocr, sur ce PC) et écrit les mots trouvés
// en JSON sur la sortie standard. Rien n'est enregistré (sauf --save, pour les essais) ni envoyé ;
// rien n'est lu dans la mémoire du jeu ni injecté.
// Options : --lang fr|en  --file capture.png (image au lieu de l'écran)  --save zone.png
//           --raw (sans passage en niveaux de gris)  --zoom k (agrandissement supplémentaire)
// Compilé par scripts/compile-native.mjs (ou à la volée par server/native.js) : syntaxe C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

[assembly: System.Reflection.AssemblyTitle("TennoPath - lecture de l'écran des reliques")]

namespace WfRelicScan {
  // Accès direct aux octets d'une image WinRT (évite la dépendance aux métadonnées du SDK Windows).
  [ComImport, Guid("5B0D3235-4DBA-4D44-865E-8F1D0E4FD04D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  unsafe interface IMemoryBufferByteAccess { void GetBuffer(out byte* buffer, out uint capacity); }

  public static class Program {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

    public static int Main(string[] args) {
      Console.OutputEncoding = new UTF8Encoding(false);
      string lang = "fr", file = null, save = null;
      bool raw = false;
      double zoom = 1.0;
      for (int i = 0; i < args.Length; i++) {
        if (args[i] == "--lang" && i + 1 < args.Length) lang = args[++i];
        else if (args[i] == "--file" && i + 1 < args.Length) file = args[++i];
        else if (args[i] == "--save" && i + 1 < args.Length) save = args[++i];
        else if (args[i] == "--raw") raw = true;
        else if (args[i] == "--zoom" && i + 1 < args.Length) double.TryParse(args[++i], NumberStyles.Float, CultureInfo.InvariantCulture, out zoom);
      }
      try {
        try { SetProcessDPIAware(); } catch { }
        Console.Out.Write(Run(lang, file, save, raw, zoom));
        return 0;
      } catch (Exception e) {
        Exception x = e is AggregateException && e.InnerException != null ? e.InnerException : e;
        Console.Out.Write("{\"ok\":false,\"error\":" + Str(x.Message) + "}");
        return 1;
      }
    }

    // Zone des récompenses : centrée horizontalement, au-dessus du centre de l'écran. Mesures de
    // référence en 1920×1080 (comme WFInfo), assez larges pour toutes les échelles d'interface.
    static Rectangle RewardZone(int w, int h, out double s) {
      s = (long)w * 9 > (long)h * 16 ? h / 1080.0 : w / 1920.0;
      int x0 = (int)Math.Max(0, w / 2.0 - 500 * s), x1 = (int)Math.Min(w, w / 2.0 + 500 * s);
      int y0 = (int)Math.Max(0, h / 2.0 - 345 * s), y1 = (int)Math.Min(h, h / 2.0 - 5 * s);
      return new Rectangle(x0, y0, Math.Max(1, x1 - x0), Math.Max(1, y1 - y0));
    }

    static string Run(string lang, string file, string save, bool raw, double zoom) {
      int cw, ch;
      double s;
      Rectangle zone;
      Bitmap crop;
      if (file != null) {
        using (Bitmap full = new Bitmap(file)) {
          cw = full.Width; ch = full.Height;
          zone = RewardZone(cw, ch, out s);
          crop = full.Clone(zone, PixelFormat.Format32bppArgb);
        }
      } else {
        IntPtr hwnd = IntPtr.Zero;
        foreach (Process p in Process.GetProcessesByName("Warframe.x64")) {
          if (p.MainWindowHandle != IntPtr.Zero) { hwnd = p.MainWindowHandle; break; }
        }
        if (hwnd == IntPtr.Zero) throw new Exception("Fenêtre de Warframe introuvable.");
        if (IsIconic(hwnd)) throw new Exception("Fenêtre de Warframe réduite.");
        RECT rc;
        GetClientRect(hwnd, out rc);
        POINT o = new POINT();
        ClientToScreen(hwnd, ref o);
        cw = rc.Right - rc.Left; ch = rc.Bottom - rc.Top;
        if (cw < 200 || ch < 200) throw new Exception("Fenêtre de Warframe trop petite.");
        zone = RewardZone(cw, ch, out s);
        crop = new Bitmap(zone.Width, zone.Height, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(crop)) g.CopyFromScreen(o.X + zone.X, o.Y + zone.Y, 0, 0, zone.Size, CopyPixelOperation.SourceCopy);
      }

      // Agrandissement (texte trop petit en 1080p pour une lecture fiable) et niveaux de gris par
      // la composante la plus claire : le texte coloré du thème ressort sur le fond sombre.
      double f = (s < 1.4 ? Math.Min(3.0, 2.0 / s) : 1.0) * Math.Max(0.5, Math.Min(3.0, zoom));
      int sw = (int)Math.Round(crop.Width * f), sh = (int)Math.Round(crop.Height * f);
      Bitmap img = new Bitmap(sw, sh, PixelFormat.Format32bppArgb);
      using (Graphics g = Graphics.FromImage(img)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.DrawImage(crop, new Rectangle(0, 0, sw, sh));
      }
      crop.Dispose();
      Rectangle all = new Rectangle(0, 0, sw, sh);
      BitmapData bd = img.LockBits(all, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
      byte[] px = new byte[bd.Stride * sh];
      Marshal.Copy(bd.Scan0, px, 0, px.Length);
      if (!raw) {
        for (int i = 0; i + 3 < px.Length; i += 4) {
          byte v = Math.Max(px[i], Math.Max(px[i + 1], px[i + 2]));
          px[i] = px[i + 1] = px[i + 2] = v;
          px[i + 3] = 255;
        }
        Marshal.Copy(px, 0, bd.Scan0, px.Length);
      }
      img.UnlockBits(bd);
      if (save != null) img.Save(save, ImageFormat.Png);
      img.Dispose();

      OcrEngine engine = null;
      string tag = lang == "en" ? "en" : lang == "fr" ? "fr" : lang;
      foreach (Windows.Globalization.Language l in OcrEngine.AvailableRecognizerLanguages) {
        if (l.LanguageTag.StartsWith(tag, StringComparison.OrdinalIgnoreCase)) { engine = OcrEngine.TryCreateFromLanguage(l); break; }
      }
      if (engine == null) engine = OcrEngine.TryCreateFromUserProfileLanguages();
      if (engine == null) throw new Exception("Reconnaissance de texte de Windows indisponible (aucune langue installée).");

      SoftwareBitmap sb = new SoftwareBitmap(BitmapPixelFormat.Bgra8, sw, sh, BitmapAlphaMode.Premultiplied);
      CopyPixels(sb, px, bd.Stride, sw, sh);
      OcrResult res = Wait(engine.RecognizeAsync(sb));

      StringBuilder js = new StringBuilder();
      js.Append("{\"ok\":true,\"lang\":").Append(Str(engine.RecognizerLanguage.LanguageTag));
      js.Append(",\"client\":[").Append(cw).Append(',').Append(ch).Append(']');
      js.Append(",\"zone\":[").Append(zone.X).Append(',').Append(zone.Y).Append(',').Append(zone.Width).Append(',').Append(zone.Height).Append(']');
      js.Append(",\"s\":").Append(Num(s)).Append(",\"lines\":[");
      bool firstLine = true;
      foreach (OcrLine line in res.Lines) {
        if (!firstLine) js.Append(',');
        firstLine = false;
        js.Append("{\"t\":").Append(Str(line.Text)).Append(",\"w\":[");
        bool firstWord = true;
        foreach (OcrWord w in line.Words) {
          if (!firstWord) js.Append(',');
          firstWord = false;
          // Coordonnées dans la zone capturée, en pixels de l'écran (avant agrandissement)
          Windows.Foundation.Rect r = w.BoundingRect;
          js.Append('[').Append(Str(w.Text)).Append(',').Append(Num(r.X / f)).Append(',').Append(Num(r.Y / f)).Append(',').Append(Num(r.Width / f)).Append(',').Append(Num(r.Height / f)).Append(']');
        }
        js.Append("]}");
      }
      js.Append("]}");
      return js.ToString();
    }

    static unsafe void CopyPixels(SoftwareBitmap sb, byte[] px, int srcStride, int w, int h) {
      using (BitmapBuffer buf = sb.LockBuffer(BitmapBufferAccessMode.Write))
      using (Windows.Foundation.IMemoryBufferReference r = buf.CreateReference()) {
        byte* dst;
        uint cap;
        ((IMemoryBufferByteAccess)r).GetBuffer(out dst, out cap);
        BitmapPlaneDescription d = buf.GetPlaneDescription(0);
        for (int y = 0; y < h; y++) Marshal.Copy(px, y * srcStride, (IntPtr)(dst + d.StartIndex + y * d.Stride), w * 4);
      }
    }

    // Attente d'une opération WinRT sans les extensions « await » de .NET (même raison).
    static T Wait<T>(Windows.Foundation.IAsyncOperation<T> op) {
      using (ManualResetEvent done = new ManualResetEvent(false)) {
        op.Completed = delegate { done.Set(); };
        if (op.Status == Windows.Foundation.AsyncStatus.Started) done.WaitOne(15000);
        if (op.Status == Windows.Foundation.AsyncStatus.Error) throw new Exception("Reconnaissance de texte : " + op.ErrorCode.Message);
        if (op.Status != Windows.Foundation.AsyncStatus.Completed) throw new Exception("Reconnaissance de texte trop longue.");
        return op.GetResults();
      }
    }

    static string Num(double v) { return Math.Round(v, 2).ToString(CultureInfo.InvariantCulture); }

    static string Str(string v) {
      StringBuilder b = new StringBuilder("\"");
      foreach (char c in v ?? "") {
        if (c == '"' || c == '\\') b.Append('\\').Append(c);
        else if (c < 0x20) b.Append("\\u").Append(((int)c).ToString("x4"));
        else b.Append(c);
      }
      return b.Append('"').ToString();
    }
  }
}
