# Schließt das Fenster "ProjectDeck" wie ein Klick auf das X (WM_CLOSE).
# Ablauf für den Test: Fenster suchen, "ready" melden, auf eine Zeile von stdin warten, dann sofort schließen.
# So ist das langsame Add-Type schon erledigt, wenn es auf Millisekunden ankommt.
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PdWin {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
}
'@
$h = [PdWin]::FindWindow($null, 'ProjectDeck')
if ($h -eq [IntPtr]::Zero) { [Console]::Out.WriteLine('nowindow'); exit 2 }
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
[void][Console]::In.ReadLine()
$ok = [PdWin]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)   # WM_CLOSE
[Console]::Out.WriteLine($(if ($ok) { 'closed' } else { 'failed' }))
