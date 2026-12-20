# Schließt das Fenster "ProjectDeck" wie ein Klick auf das X (WM_CLOSE).
# Ablauf für den Test: Fenster suchen, "ready" melden, auf eine Zeile von stdin warten, dann sofort schließen.
# So ist das langsame Add-Type schon erledigt, wenn es auf Millisekunden ankommt.
# Gesucht wird unter den sichtbaren Fenstern der Prozesse projectdeck.exe (nicht das Konsolenfenster des Debug-Builds).
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PdWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  public static List<string> Seen = new List<string>();
  public static IntPtr Find(uint[] pids, string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0) return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      bool vis = IsWindowVisible(h);
      Seen.Add(string.Format("pid={0} visible={1} class={2} title={3}", pid, vis, c, t));
      if (found == IntPtr.Zero && vis && t.ToString() == title) found = h;
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
$pids = [uint32[]]@(Get-Process -Name projectdeck -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
$h = [IntPtr]::Zero
if ($pids.Count -gt 0) { $h = [PdWin]::Find($pids, 'ProjectDeck') }
if ($h -eq [IntPtr]::Zero) {
  [Console]::Out.WriteLine("nowindow (Prozesse: $($pids -join ', '))")
  foreach ($s in [PdWin]::Seen) { [Console]::Out.WriteLine("  $s") }
  exit 2
}
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
[void][Console]::In.ReadLine()
$ok = [PdWin]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)   # WM_CLOSE
[Console]::Out.WriteLine($(if ($ok) { 'closed' } else { 'failed' }))
