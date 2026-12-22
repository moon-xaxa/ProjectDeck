# Drückt Strg+Alt+P wie auf der Tastatur (Windows). Für tests/e2e/e2e.mjs.
# Prüft vorher und meldet: Hat die App das Kürzel angemeldet? Kommen erzeugte Tastendrücke überhaupt an (Gegenprobe
# mit einem eigenen Kürzel)? So ist ein Fehler der App von einem Problem des Testrechners zu unterscheiden.
#
# -Watch <Ordner>: im Hintergrund auf die Datei „press“ warten, dann drücken und das Ergebnis nach „pressed“ schreiben.
# In der CI nötig: Der Test läuft dort ohne Administratorrechte, im Vordergrund ist aber ein Fenster mit solchen, und
# Windows verwirft dann Eingaben von Programmen mit weniger Rechten.
param([string]$Watch)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class PdKeys {
  [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr h; public uint msg; public IntPtr w; public IntPtr l; public uint time; public int x; public int y; }
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] static extern bool PeekMessage(out MSG m, IntPtr h, uint min, uint max, uint remove);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static void Press(byte vk) {
    byte[] keys = { 0x11, 0x12, vk };                 // Strg, Alt, Taste
    foreach (byte k in keys) { keybd_event(k, 0, 0, UIntPtr.Zero); Thread.Sleep(30); }
    Array.Reverse(keys);
    foreach (byte k in keys) keybd_event(k, 0, 2, UIntPtr.Zero);
  }
  public static bool Taken(byte vk) {
    if (!RegisterHotKey(IntPtr.Zero, 1, 3, vk)) return true;
    UnregisterHotKey(IntPtr.Zero, 1);
    return false;
  }
  public static bool OwnWorks(byte vk) {
    if (!RegisterHotKey(IntPtr.Zero, 2, 3, vk)) return false;
    Press(vk);
    MSG m; bool got = false;
    for (int i = 0; i < 50 && !got; i++) { got = PeekMessage(out m, IntPtr.Zero, 0x312, 0x312, 1); Thread.Sleep(20); }
    UnregisterHotKey(IntPtr.Zero, 2);
    return got;
  }
  public static uint ForegroundPid() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid; }
}
'@
function Send-Hotkey {
  $fg = Get-Process -Id ([PdKeys]::ForegroundPid()) -ErrorAction SilentlyContinue
  "Vordergrund: $($fg.ProcessName)"
  "Kürzel angemeldet: $([PdKeys]::Taken(0x50))"
  "Gegenprobe (Strg+Alt+F9): $([PdKeys]::OwnWorks(0x78))"
  [PdKeys]::Press(0x50)
}
if (-not $Watch) { Send-Hotkey; exit 0 }
$request = Join-Path $Watch 'press'
$end = (Get-Date).AddMinutes(20)
while ((Get-Date) -lt $end) {
  if (Test-Path -LiteralPath $request) {
    Remove-Item -LiteralPath $request
    $text = try { (Send-Hotkey) -join "`n" } catch { "Fehler: $_" }
    [IO.File]::WriteAllText((Join-Path $Watch 'pressed.tmp'), $text)
    Move-Item -LiteralPath (Join-Path $Watch 'pressed.tmp') -Destination (Join-Path $Watch 'pressed') -Force
  }
  Start-Sleep -Milliseconds 100
}
