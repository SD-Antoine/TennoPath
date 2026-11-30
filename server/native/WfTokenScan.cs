// Lecteur du jeton de session de Warframe (méthode 2, avec l'accord du joueur) : cherche en lecture
// seule la chaîne « ?accountId=<24 hex>&nonce=<chiffres> » dans la mémoire du client du jeu et
// l'écrit en JSON sur la sortie standard. Ne modifie rien, n'écrit rien sur le disque, n'envoie rien.
// Compilé avec l'application (scripts/compile-native.mjs) ; repli sur PowerShell sans compilation.
// Syntaxe C# 5 (compilateur de .NET Framework fourni avec Windows).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

[assembly: System.Reflection.AssemblyTitle("TennoPath - lecture du jeton de session")]
[assembly: System.Reflection.AssemblyProduct("TennoPath")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

public static class WfTokenScan {
  [StructLayout(LayoutKind.Sequential)]
  public struct MBI {
    public IntPtr BaseAddress; public IntPtr AllocationBase; public uint AllocationProtect; public uint Align1;
    public IntPtr RegionSize; public uint State; public uint Protect; public uint Type; public uint Align2;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, out MBI info, IntPtr len);

  static bool IsHex(byte b) { return (b >= 48 && b <= 57) || (b >= 97 && b <= 102) || (b >= 65 && b <= 70); }

  public static string Scan(string processName, int pid) {
    Process p = null;
    if (pid > 0) { try { p = Process.GetProcessById(pid); } catch { } }
    if (p == null) {
      Process[] ps = Process.GetProcessesByName(processName);
      if (ps.Length == 0) return "{\"error\":\"process\"}";
      p = ps[0];
    }
    IntPtr h = OpenProcess(0x0400 | 0x0010, false, p.Id); // QUERY_INFORMATION | VM_READ (lecture seule)
    if (h == IntPtr.Zero) return "{\"error\":\"open\",\"code\":" + Marshal.GetLastWin32Error() + "}";
    byte[] pat = Encoding.ASCII.GetBytes("?accountId=");
    byte[] amp = Encoding.ASCII.GetBytes("&nonce=");
    Dictionary<string, int> counts = new Dictionary<string, int>();
    Stopwatch sw = Stopwatch.StartNew();
    const int CH = 8 * 1024 * 1024;
    byte[] buf = new byte[CH + 128];
    long addr = 0;
    long scanned = 0;
    MBI m;
    int mbiSize = Marshal.SizeOf(typeof(MBI));
    try {
      while (VirtualQueryEx(h, new IntPtr(addr), out m, new IntPtr(mbiSize)) != IntPtr.Zero) {
        long baseA = m.BaseAddress.ToInt64();
        long size = m.RegionSize.ToInt64();
        uint prot = m.Protect;
        bool readable = m.State == 0x1000 && (prot & 0x100) == 0 && (prot & 0x01) == 0 && (prot & 0xEE) != 0;
        if (readable && m.Type == 0x20000 && size <= 1024L * 1024 * 1024) {
          for (long off = 0; off < size; off += CH) {
            int len = (int)Math.Min((long)CH + 128, size - off);
            IntPtr read;
            if (!ReadProcessMemory(h, new IntPtr(baseA + off), buf, new IntPtr(len), out read)) continue;
            int n = (int)read.ToInt64();
            scanned += n;
            int i = 0;
            while (true) {
              i = Array.IndexOf(buf, (byte)0x3F, i, Math.Max(0, n - i));
              if (i < 0 || i > n - (pat.Length + 24 + amp.Length + 1)) break;
              bool ok = true;
              for (int j = 1; j < pat.Length; j++) if (buf[i + j] != pat[j]) { ok = false; break; }
              if (ok) {
                int s = i + pat.Length;
                for (int j = 0; j < 24; j++) if (!IsHex(buf[s + j])) { ok = false; break; }
                int k = s + 24;
                if (ok) for (int j = 0; j < amp.Length; j++) if (buf[k + j] != amp[j]) { ok = false; break; }
                if (ok) {
                  k += amp.Length;
                  StringBuilder nonce = new StringBuilder();
                  while (k < n && buf[k] >= 48 && buf[k] <= 57 && nonce.Length < 30) { nonce.Append((char)buf[k]); k++; }
                  if (nonce.Length > 0) {
                    string key = Encoding.ASCII.GetString(buf, s, 24).ToLowerInvariant() + "|" + nonce.ToString();
                    int c; counts.TryGetValue(key, out c); counts[key] = c + 1;
                  }
                }
              }
              i++;
            }
          }
        }
        long next = baseA + size;
        if (next <= addr || next >= 0x7FFFFFFFFFFFL) break;
        addr = next;
        if (sw.ElapsedMilliseconds > 90000) break;
      }
    } finally { CloseHandle(h); }
    List<KeyValuePair<string, int>> list = new List<KeyValuePair<string, int>>(counts);
    list.Sort(delegate (KeyValuePair<string, int> a, KeyValuePair<string, int> b) { return b.Value.CompareTo(a.Value); });
    StringBuilder sb = new StringBuilder();
    sb.Append("{\"pid\":" + p.Id + ",\"ms\":" + sw.ElapsedMilliseconds + ",\"scannedMB\":" + (scanned / 1048576) + ",\"candidates\":[");
    for (int x = 0; x < list.Count && x < 5; x++) {
      string[] parts = list[x].Key.Split('|');
      if (x > 0) sb.Append(",");
      sb.Append("{\"accountId\":\"" + parts[0] + "\",\"nonce\":\"" + parts[1] + "\",\"hits\":" + list[x].Value + "}");
    }
    sb.Append("]}");
    return sb.ToString();
  }
}

public static class Program {
  public static int Main(string[] args) {
    string name = args.Length > 0 ? args[0] : "Warframe.x64";
    int pid = 0;
    if (args.Length > 1) int.TryParse(args[1], out pid);
    Console.Out.Write(WfTokenScan.Scan(name, pid));
    return 0;
  }
}
