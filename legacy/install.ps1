# ProjectDeck – Installation der alten PowerShell-Version (einmalig ausführen, darf wiederholt werden)
#  - legt die Desktop-Verknüpfung "ProjectDeck.lnk" an (und entfernt die alte "Projekt-Dashboard.lnk")
#  - Icon: assets\icons\icon.ico (dasselbe wie in der App)
# Es wird KEIN Autostart-Eintrag angelegt.

$ErrorActionPreference = 'Stop'

$DashDir   = Split-Path -Parent $PSScriptRoot      # Projektordner (dieses Skript liegt in legacy\)
$IconFile  = Join-Path $DashDir 'assets\icons\icon.ico'
$StartFile = Join-Path $PSScriptRoot 'start.ps1'
$Desktop   = [Environment]::GetFolderPath('Desktop')
$LinkFile  = Join-Path $Desktop 'ProjectDeck.lnk'
$OldLink   = Join-Path $Desktop 'Projekt-Dashboard.lnk'   # Name vor der Umbenennung
$PsExe     = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Conhost   = Join-Path $env:SystemRoot 'System32\conhost.exe'

# ---------------------------------------------------------------- conhost --headless prüfen
function Test-HeadlessConhost {
    if (-not (Test-Path -LiteralPath $Conhost)) { return $false }
    $marker = Join-Path $env:TEMP ('projekt-dashboard-headless-{0}.txt' -f [guid]::NewGuid().ToString('N'))
    try {
        $cmd = "Set-Content -LiteralPath '$marker' -Value ok"
        Start-Process -FilePath $Conhost -ArgumentList ('--headless "{0}" -NoProfile -Command "{1}"' -f $PsExe, $cmd) | Out-Null
        for ($i = 0; $i -lt 40; $i++) {
            if (Test-Path -LiteralPath $marker) { return $true }
            Start-Sleep -Milliseconds 250
        }
        return $false
    } finally {
        Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
    }
}

# ---------------------------------------------------------------- Ablauf
Write-Host 'ProjectDeck – Installation' -ForegroundColor Yellow

if (-not (Test-Path -LiteralPath $IconFile)) {
    Write-Host "  Abbruch: Icon nicht gefunden: $IconFile" -ForegroundColor Red
    exit 1
}

$shell = New-Object -ComObject WScript.Shell

# Ist die Datei eine Verknüpfung auf dieses Dashboard (alter oder neuer Name)?
function Test-OurLink($Shell, [string]$Path) {
    try {
        $old = $Shell.CreateShortcut($Path)
        $ours = ($old.Arguments -match 'start\.ps1') -and
                (($old.Description -like '*ProjectDeck*') -or ($old.Description -like '*Projekt-Dashboard*') -or ($old.Arguments -match 'Dashboard'))
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($old)
        return $ours
    } catch { return $false }
}

# Vorhandene Datei gleichen Namens nur ersetzen, wenn sie unsere Verknüpfung ist
if (Test-Path -LiteralPath $LinkFile) {
    $ours = Test-OurLink $shell $LinkFile
    if (-not $ours) {
        Write-Host "  Abbruch: Auf dem Desktop liegt bereits eine andere Datei namens 'ProjectDeck.lnk'." -ForegroundColor Red
        Write-Host "  Bitte umbenennen oder entfernen und install.ps1 erneut ausführen."
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
        exit 1
    }
    Write-Host '  Vorhandene Dashboard-Verknüpfung wird ersetzt.'
}

$headless = Test-HeadlessConhost
$lnk = $shell.CreateShortcut($LinkFile)
if ($headless) {
    $lnk.TargetPath = $Conhost
    $lnk.Arguments  = ('--headless "{0}" -NoProfile -ExecutionPolicy Bypass -File "{1}"' -f $PsExe, $StartFile)
    $lnk.WindowStyle = 1
} else {
    $lnk.TargetPath = $PsExe
    $lnk.Arguments  = ('-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $StartFile)
    $lnk.WindowStyle = 7     # minimiert, damit kaum etwas aufblitzt
}
$lnk.WorkingDirectory = $DashDir
$lnk.IconLocation     = "$IconFile,0"
$lnk.Description      = 'ProjectDeck öffnen'
$lnk.Save()
[void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($lnk)
[void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)

$mode = if ($headless) { 'conhost --headless (kein Konsolenfenster)' } else { 'powershell -WindowStyle Hidden (Fallback)' }
Write-Host "  Verknüpfung angelegt:  $LinkFile"
# Alte Verknüpfung von vor der Umbenennung entfernen, aber nur, wenn sie wirklich unsere ist
if (Test-Path -LiteralPath $OldLink) {
    $shell2 = New-Object -ComObject WScript.Shell
    if (Test-OurLink $shell2 $OldLink) {
        Remove-Item -LiteralPath $OldLink -Force
        Write-Host "  Alte Verknüpfung entfernt: $OldLink"
    }
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell2)
}
Write-Host "  Startmodus:            $mode"
Write-Host ''
Write-Host 'Fertig. ProjectDeck startet per Doppelklick auf "ProjectDeck" auf dem Desktop.' -ForegroundColor Green
