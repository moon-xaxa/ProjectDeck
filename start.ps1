# ProjectDeck – Start (wird vom Desktop-Icon aufgerufen)
# 1. Läuft der eigene Server schon? -> vorhandenes Fenster nach vorne holen oder neues öffnen
# 2. Sonst Port selbst öffnen und sofort Edge im App-Modus starten (Ersatz: Standardbrowser).
#    Anfragen, die Edge schickt, bevor der Server fertig ist, hält Windows (http.sys) in einer Warteschlange.
# 3. Danach in diesem (versteckten) Prozess server.ps1 ausführen und den offenen Port übergeben.
#    So startet nur ein PowerShell-Prozess, und Server und Fenster fahren gleichzeitig hoch.

$ErrorActionPreference = 'Stop'

$Port        = 8765
$DashDir     = $PSScriptRoot
$Url         = "http://localhost:$Port/"
$ServerFile  = Join-Path $DashDir 'server.ps1'
$DataDir     = Join-Path $DashDir 'data'
# Edge-Profil liegt unter %LOCALAPPDATA% (außerhalb des Projektordners).
# Es enthält nur Zwischenspeicher und lässt sich jederzeit neu erzeugen: Fehlt es, wird es aus
# $SeedProfileDir im Projektordner kopiert oder, falls auch das fehlt, von Edge neu angelegt.
# Ordnername stammt aus der Zeit vor der Umbenennung in ProjectDeck; bleibt, damit Fenstergröße usw. erhalten bleiben
$ProfileDir     = Join-Path $env:LOCALAPPDATA 'Projekt-Dashboard\edge-profile'
$SeedProfileDir = Join-Path $DataDir 'edge-profile'
$LogFile    = Join-Path $DataDir 'server.log'
$WindowTitle = 'ProjectDeck'

function Show-Message([string]$Text, [string]$Icon = 'Warning') {
    Add-Type -AssemblyName System.Windows.Forms   # erst hier laden, spart beim normalen Start Zeit
    [void][System.Windows.Forms.MessageBox]::Show($Text, 'ProjectDeck',
        [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::$Icon)
}

function Test-PortListening {
    foreach ($ep in [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()) {
        if ($ep.Port -eq $Port) { return $true }
    }
    return $false
}

# Liefert 'ours' (eigener Server), 'other' (Port anderweitig belegt), 'busy' oder 'none'
function Get-ServerState {
    # Zuerst ohne Verbindungsversuch prüfen: Unter Windows dauert ein abgelehnter
    # Verbindungsaufbau zu localhost sonst rund 2 Sekunden.
    if (-not (Test-PortListening)) { return 'none' }
    $req = [System.Net.HttpWebRequest]::Create("${Url}api/ping")
    $req.Proxy = $null
    $req.Timeout = 5000
    $req.ReadWriteTimeout = 5000
    try {
        $resp = $req.GetResponse()
        try {
            $reader = New-Object System.IO.StreamReader($resp.GetResponseStream())
            $text = $reader.ReadToEnd()
        } finally { $resp.Close() }
        if ($text -match '"app"\s*:\s*"(projectdeck|projekt-dashboard)"') { return 'ours' }   # alter Name: noch laufender Server von vor der Umbenennung
        return 'other'
    } catch [System.Net.WebException] {
        $ex = $_.Exception
        if ($null -ne $ex.Response) { $ex.Response.Close(); return 'other' }   # antwortet, aber nicht wir
        if ($ex.Status -eq [System.Net.WebExceptionStatus]::Timeout) { return 'busy' }
        if (Test-PortListening) { return 'other' }
        return 'none'
    }
}

function Find-Edge {
    # Übliche Installationsorte zuerst prüfen, das ist schneller als Registry und PATH
    foreach ($base in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
        if ($base) {
            $c = Join-Path $base 'Microsoft\Edge\Application\msedge.exe'
            if ([IO.File]::Exists($c)) { return $c }
        }
    }
    $candidates = New-Object System.Collections.Generic.List[string]
    $cmd = Get-Command 'msedge.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { $candidates.Add($cmd.Source) }
    foreach ($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
                       'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe',
                       'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe')) {
        try { $v = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).'(default)'; if ($v) { $candidates.Add($v.Trim('"')) } } catch { }
    }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c }
    }
    return $null
}

function Invoke-BringToFront {
    if (-not ('DashboardWindow' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class DashboardWindow {
    private delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int max);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

    public static IntPtr Find(string title) {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            if (!IsWindowVisible(h)) return true;
            StringBuilder sb = new StringBuilder(512);
            GetWindowText(h, sb, sb.Capacity);
            string t = sb.ToString();
            if (t == title || t.StartsWith(title + " ")) {
                uint pid;
                GetWindowThreadProcessId(h, out pid);
                try {
                    if (Process.GetProcessById((int)pid).ProcessName.Equals("msedge", StringComparison.OrdinalIgnoreCase)) {
                        found = h;
                        return false;
                    }
                } catch { }
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static bool Activate(string title) {
        IntPtr h = Find(title);
        if (h == IntPtr.Zero) return false;
        ShowWindow(h, IsIconic(h) ? 9 : 5);   // SW_RESTORE : SW_SHOW
        if (!SetForegroundWindow(h) || GetForegroundWindow() != h) {
            // Windows verweigert den Fokuswechsel manchmal; ein kurzer Alt-Tastendruck hebt die Sperre auf
            keybd_event(0x12, 0, 0, UIntPtr.Zero);
            keybd_event(0x12, 0, 2, UIntPtr.Zero);
            SetForegroundWindow(h);
        }
        return true;
    }
}
'@
    }
    return [DashboardWindow]::Activate($WindowTitle)
}

# Legt das Edge-Profil auf C: an. Gibt es im Projektordner ein altes Profil, wird es ohne die
# großen, von Edge selbst nachladbaren Caches übernommen (Fenstergröße, Zoom usw. bleiben erhalten).
# Kopiert wird erst in einen Zwischenordner, damit ein abgebrochener Kopiervorgang kein halbes Profil hinterlässt.
function Initialize-EdgeProfile {
    if (Test-Path -LiteralPath $ProfileDir) { return }
    $parent = Split-Path -Parent $ProfileDir
    if (-not (Test-Path -LiteralPath $parent)) { [void](New-Item -ItemType Directory -Path $parent -Force) }
    if (Test-Path -LiteralPath $SeedProfileDir) {
        $tmp = "$ProfileDir.kopie"
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
        $robocopy = Join-Path $env:SystemRoot 'System32\robocopy.exe'
        & $robocopy $SeedProfileDir $tmp /E /R:0 /W:0 /NFL /NDL /NJH /NJS /NP `
            /XD component_crx_cache ProvenanceData Cache 'Code Cache' GPUCache GPUPersistentCache ShaderCache GrShaderCache DawnCache Crashpad BrowserMetrics `
            /XF lockfile 'Singleton*' | Out-Null
        if ($LASTEXITCODE -lt 8 -and (Test-Path -LiteralPath $tmp)) {
            try { Rename-Item -LiteralPath $tmp -NewName (Split-Path -Leaf $ProfileDir); return } catch { }
        }
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (-not (Test-Path -LiteralPath $ProfileDir)) { [void](New-Item -ItemType Directory -Path $ProfileDir -Force) }
}

function Open-DashboardWindow {
    $edge = Find-Edge
    if (-not $edge) {
        Start-Process $Url
        return
    }
    Initialize-EdgeProfile
    $edgeArgs = @(
        "--app=$Url"
        "--user-data-dir=`"$ProfileDir`""
        '--window-size=1400,900'
        '--no-first-run'
        '--no-default-browser-check'
        # Nichts, was das Fenster nicht braucht: keine Erweiterungen, kein Sync, keine Hintergrund-Downloads
        '--disable-extensions'
        '--disable-sync'
        '--disable-component-update'
        '--disable-background-networking'
        '--disable-default-apps'
        '--no-pings'
        # Kein "Übersetzen"-Angebot von Edge
        '--disable-features=Translate,msEdgeTranslate'
        # Heartbeat auch bei minimiertem Fenster nicht drosseln
        '--disable-background-timer-throttling'
        '--disable-renderer-backgrounding'
        '--disable-backgrounding-occluded-windows'
    ) -join ' '
    [void][Diagnostics.Process]::Start($edge, $edgeArgs)
}

# ---------------------------------------------------------------- Ablauf
# Mutex verhindert, dass ein schneller Doppelklick zwei Server/Fenster startet.
# Er wird freigegeben, sobald der Port offen ist; ein zweiter Start sieht dann den laufenden Server.
$mutex = New-Object System.Threading.Mutex($false, 'Local\ProjektDashboard.Start')
$listener = $null
try {
    try { [void]$mutex.WaitOne(30000) } catch [System.Threading.AbandonedMutexException] { }

    $state = Get-ServerState
    if ($state -eq 'busy') { Start-Sleep -Seconds 2; $state = Get-ServerState }

    if ($state -eq 'ours' -or $state -eq 'busy') {
        if (-not (Invoke-BringToFront)) { Open-DashboardWindow }
        return
    }

    if ($state -eq 'other') {
        Show-Message ("Port $Port wird bereits von einem anderen Programm verwendet.`n`n" +
            "Bitte das andere Programm beenden oder in server.ps1 und start.ps1 einen anderen Port eintragen.") 'Error'
        return
    }

    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add($Url)
    try {
        $listener.Start()
    } catch {
        $listener = $null
        Show-Message ("Port $Port konnte nicht geöffnet werden:`n`n" + $_.Exception.Message) 'Error'
        return
    }
    Open-DashboardWindow
} catch {
    if ($listener) { try { $listener.Close() } catch { }; $listener = $null }
    Show-Message ("Das Dashboard konnte nicht gestartet werden:`n`n" + $_.Exception.Message) 'Error'
} finally {
    try { $mutex.ReleaseMutex() } catch { }
    $mutex.Dispose()
}

if ($listener) {
    Set-Location -LiteralPath $DashDir
    try {
        & $ServerFile -Port $Port -Listener $listener
    } catch {
        try { $listener.Close() } catch { }
        Show-Message ("Der Dashboard-Server ist unerwartet beendet worden:`n`n" + $_.Exception.Message +
            "`n`nDetails stehen evtl. in:`n$LogFile") 'Error'
    }
}
