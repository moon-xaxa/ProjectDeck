# ProjectDeck – Installation (einmalig ausführen, darf wiederholt werden)
#  - erzeugt assets\icon.ico (Bernstein/Orange-Verlauf mit 2x2-Kacheln)
#  - legt die Desktop-Verknüpfung "ProjectDeck.lnk" an (und entfernt die alte "Projekt-Dashboard.lnk")
# Es wird KEIN Autostart-Eintrag angelegt.

$ErrorActionPreference = 'Stop'

$DashDir   = $PSScriptRoot
$AssetsDir = Join-Path $DashDir 'assets'
$IconFile  = Join-Path $AssetsDir 'icon.ico'
$StartFile = Join-Path $DashDir 'start.ps1'
$Desktop   = [Environment]::GetFolderPath('Desktop')
$LinkFile  = Join-Path $Desktop 'ProjectDeck.lnk'
$OldLink   = Join-Path $Desktop 'Projekt-Dashboard.lnk'   # Name vor der Umbenennung
$PsExe     = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Conhost   = Join-Path $env:SystemRoot 'System32\conhost.exe'

Add-Type -AssemblyName System.Drawing

# ---------------------------------------------------------------- Icon zeichnen
function New-RoundedRectPath([single]$X, [single]$Y, [single]$W, [single]$H, [single]$R) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = [Math]::Min($R * 2, [Math]::Min($W, $H))
    if ($d -le 0) { $p.AddRectangle((New-Object System.Drawing.RectangleF($X, $Y, $W, $H))); return , $p }
    $p.AddArc($X, $Y, $d, $d, 180, 90)
    $p.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $p.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $p.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return , $p
}

function New-IconPng([int]$Size) {
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $g.SmoothingMode     = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.PixelOffsetMode   = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)

        $s = [single]$Size
        $margin = if ($Size -ge 48) { [single]($s * 0.03) } else { [single]0 }
        $box = $s - 2 * $margin
        $radius = [single]($box * 0.23)

        # Hintergrund: abgerundetes Quadrat, Verlauf Bernstein -> Orange
        $bg = New-RoundedRectPath $margin $margin $box $box $radius
        $amber  = [System.Drawing.ColorTranslator]::FromHtml('#f59e0b')
        $orange = [System.Drawing.ColorTranslator]::FromHtml('#ea580c')
        $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            (New-Object System.Drawing.PointF($margin, $margin)),
            (New-Object System.Drawing.PointF(($margin + $box), ($margin + $box))),
            $amber, $orange)
        $brush.WrapMode = [System.Drawing.Drawing2D.WrapMode]::TileFlipXY   # keine Kanten am Verlaufsende
        $g.FillPath($brush, $bg)
        $brush.Dispose()
        $bg.Dispose()

        # 2x2 helle Kacheln
        $inset = [single]($box * 0.235)
        $gap   = [single]([Math]::Max(1.0, $box * 0.07))
        $tile  = [single](($box - 2 * $inset - $gap) / 2)
        if ($Size -le 32) {
            # auf ganze Pixel runden, damit kleine Icons scharf bleiben
            $tile = [single][Math]::Round($tile)
            $gap = [single][Math]::Max(1, [Math]::Round($gap))
            $inset = [single](($s - 2 * $tile - $gap) / 2)
            $inset = [single][Math]::Floor($inset)
        }
        $tileRadius = if ($Size -le 16) { [single]0.8 } else { [single]($tile * 0.24) }
        $light = New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#fff7ed'))
        $origin = $margin + $inset
        foreach ($row in 0, 1) {
            foreach ($col in 0, 1) {
                $x = [single]($origin + $col * ($tile + $gap))
                $y = [single]($origin + $row * ($tile + $gap))
                $tp = New-RoundedRectPath $x $y $tile $tile $tileRadius
                $g.FillPath($light, $tp)
                $tp.Dispose()
            }
        }
        $light.Dispose()
    } finally {
        $g.Dispose()
    }
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return , $ms.ToArray()
}

function Save-Ico([string]$Path, [int[]]$Sizes) {
    $images = @()
    foreach ($sz in $Sizes) { $images += , @{ Size = $sz; Data = (New-IconPng $sz) } }

    $fs = [System.IO.File]::Create($Path)
    $w = New-Object System.IO.BinaryWriter($fs)
    try {
        # ICONDIR
        $w.Write([UInt16]0)                 # reserviert
        $w.Write([UInt16]1)                 # Typ 1 = Icon
        $w.Write([UInt16]$images.Count)
        # ICONDIRENTRY je Bild
        $offset = 6 + 16 * $images.Count
        foreach ($img in $images) {
            $dim = if ($img.Size -ge 256) { 0 } else { $img.Size }
            $w.Write([byte]$dim)            # Breite (0 = 256)
            $w.Write([byte]$dim)            # Höhe
            $w.Write([byte]0)               # Farbpalette
            $w.Write([byte]0)               # reserviert
            $w.Write([UInt16]1)             # Farbebenen
            $w.Write([UInt16]32)            # Bit pro Pixel
            $w.Write([UInt32]$img.Data.Length)
            $w.Write([UInt32]$offset)
            $offset += $img.Data.Length
        }
        foreach ($img in $images) { $w.Write([byte[]]$img.Data) }
    } finally {
        $w.Dispose()
        $fs.Dispose()
    }
}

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

if (-not (Test-Path -LiteralPath $AssetsDir)) { [void](New-Item -ItemType Directory -Path $AssetsDir -Force) }
Save-Ico -Path $IconFile -Sizes @(256, 48, 32, 16)
Write-Host "  Icon erzeugt:          $IconFile"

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
