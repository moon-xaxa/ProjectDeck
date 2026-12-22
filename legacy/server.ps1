# ProjectDeck – lokaler HTTP-Server (Windows PowerShell 5.1)
# Läuft im versteckten Prozess von start.ps1: start.ps1 öffnet den Port, startet das Fenster und
# übergibt den laufenden Listener (-Listener). Ohne -Listener öffnet der Server den Port selbst.
# Beendet sich selbst, wenn das Fenster keine Lebenszeichen (Heartbeats) mehr sendet.
#
# Projekte kommen aus zwei Quellen:
#   (a) Scan-Ordner: jeder direkte Unterordner ist ein Projekt
#   (b) einzeln hinzugefügte Projektordner (manualPaths)
# Ein Projekt wird über seinen vollständigen, normalisierten Pfad adressiert (id).

param(
    [int]$Port = 8765,
    [System.Net.HttpListener]$Listener = $null,  # schon gestarteter Listener aus start.ps1
    [string]$DataDirOverride = '',               # nur für Tests: eigener Datenordner statt data\
    [string]$DefaultScanRootOverride = ''        # nur für Tests: Standard-Scan-Ordner statt des übergeordneten Ordners
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

# ---------------------------------------------------------------- Einstellungen
$HeartbeatTimeoutSec = 20       # ohne Heartbeat so lange -> beenden
$StartupGraceSec     = 60       # Schonfrist bis zum ersten Heartbeat
$MaxBodyBytes        = 1MB
$MaxImportBytes      = 15MB     # Import einer Sicherung darf größer sein
$MaxLogBytes         = 1MB
$ScanMaxEntries      = 20000    # "Zuletzt geändert": höchstens so viele Einträge pro Projekt
$ScanMaxMs           = 1500     # ... oder so viele Millisekunden
$CacheTtlSec         = 60       # Ergebnisse von "Zuletzt geändert" so lange merken
$MaxCategories       = 50
$MaxScanRoots        = 30
$MaxManualPaths      = 500
$AutoBackupsKept     = 7        # tägliche Sicherungen dashboard.auto-<Tag>.json
# Heißen in der Seitenleiste schon so (Deutsch und Englisch)
$ReservedCategories  = @('Alle', 'Ohne Kategorie', 'All', 'No category')

# Projektordner: dieses Skript liegt in legacy\, web\, data\ und assets\ liegen eine Ebene höher
$DashDir         = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\')
$DefaultScanRoot = Split-Path -Parent $DashDir           # Ordner, in dem das Dashboard liegt
if ($DefaultScanRootOverride) { $DefaultScanRoot = [IO.Path]::GetFullPath($DefaultScanRootOverride).TrimEnd('\') }
$WebDir          = Join-Path $DashDir 'web'
$DataDir         = Join-Path $DashDir 'data'
if ($DataDirOverride) { $DataDir = [IO.Path]::GetFullPath($DataDirOverride).TrimEnd('\') }
$DataFile        = Join-Path $DataDir 'dashboard.json'
$LogFile         = Join-Path $DataDir 'server.log'
$IconFile        = Join-Path $DashDir 'assets\icons\icon.ico'

$Utf8 = New-Object System.Text.UTF8Encoding $false
$IC   = [StringComparison]::OrdinalIgnoreCase

$ValidStatus   = @('idee', 'aktiv', 'pausiert', 'fertig')
$ValidPriority = @('hoch', 'mittel', 'niedrig')

# Feste Farbpalette für Kategorien: warme, gedämpfte Töne, gut lesbar auf --surface
$Palette = @('#e0a84f', '#e07b5a', '#d58aa0', '#b48ec9', '#8fa6c9', '#7fb3a3', '#a8b86a', '#c9a27e')

# Ordner, die beim Ermitteln von "Zuletzt geändert" nicht betreten werden
$ExcludedDirNames = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($n in @('.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.cache',
                 'target', '.pytest_cache', '.mypy_cache', '.turbo', '.vercel', 'coverage', '.playwright-mcp')) {
    [void]$ExcludedDirNames.Add($n)
}
# Beim Dashboard-Projekt selbst zählen data\ (Daten, Log) und _lokal\ (Notizen) nicht mit
$ExcludedFullPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
[void]$ExcludedFullPaths.Add($DataDir)
[void]$ExcludedFullPaths.Add((Join-Path $DashDir '_lokal'))

# Systemordner, die nie als Projekt oder Scan-Ordner hinzugefügt werden dürfen
$ForbiddenRoots = New-Object System.Collections.Generic.List[string]
foreach ($f in @($env:SystemRoot, $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:ProgramW6432)) {
    if ($f) { $ForbiddenRoots.Add($f.TrimEnd('\')) }
}
# Zu weit gefasst als Projekt oder Scan-Ordner (nur der Ordner selbst): Unterordner sind ganze Benutzerordner usw.
$TooWideRoots = @("$env:SystemDrive\Users", $env:ProgramData, (Split-Path -Parent $env:USERPROFILE)) | Where-Object { $_ }
# Ordner direkt im Benutzerordner, die nie über das Dashboard gelöscht werden (wie in app/core/src/paths.rs)
$PersonalDirs = @('Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'Movies', 'AppData', 'Library', 'Applications',
                  'Public', 'Favorites', 'Contacts', 'Links', 'Saved Games', 'Searches', 'Templates', 'Schreibtisch', 'Dokumente',
                  'Bilder', 'Musik', 'Öffentlich', 'Vorlagen', 'snap', 'Dropbox', 'Nextcloud', 'iCloudDrive', 'Google Drive')

$ContentTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.ico'  = 'image/x-icon'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
}

Add-Type -AssemblyName System.Web.Extensions
$JsonParser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$JsonParser.MaxJsonLength = 16MB

if (-not (Test-Path -LiteralPath $DataDir)) {
    [void](New-Item -ItemType Directory -Path $DataDir -Force)
}

# ---------------------------------------------------------------- Log
function Write-Log([string]$Message) {
    try {
        if ((Test-Path -LiteralPath $LogFile) -and ((Get-Item -LiteralPath $LogFile).Length -gt $MaxLogBytes)) {
            $old = "$LogFile.1"
            if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
            Move-Item -LiteralPath $LogFile -Destination $old -Force
        }
        $line = '{0}  {1}{2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message, [Environment]::NewLine
        [IO.File]::AppendAllText($LogFile, $line, $Utf8)
    } catch { }
}

# ---------------------------------------------------------------- Hilfsfunktionen
# Fehler mit HTTP-Status, festem Code (für die Übersetzung in der Oberfläche) und Werten für Platzhalter.
# Der deutsche Text bleibt für das Log und als Ersatz, falls die Oberfläche den Code nicht kennt.
class ApiError : System.Exception {
    [int]$Status
    [string]$Code
    [hashtable]$Params
    ApiError([int]$status, [string]$message) : base($message) { $this.Status = $status; $this.Code = ''; $this.Params = @{} }
    ApiError([int]$status, [string]$code, [string]$message, [hashtable]$params) : base($message) {
        $this.Status = $status; $this.Code = $code; $this.Params = $params
    }
}

function Get-IsoUtc([datetime]$Date) {
    return $Date.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
}

function ConvertTo-JsonText($Value) {
    return (ConvertTo-Json -InputObject $Value -Depth 10 -Compress)
}

function Send-Bytes($Response, [int]$Status, [string]$ContentType, [byte[]]$Bytes) {
    $Response.StatusCode = $Status
    $Response.ContentType = $ContentType
    $Response.Headers['Cache-Control'] = 'no-store'
    $Response.Headers['X-Content-Type-Options'] = 'nosniff'
    $Response.ContentLength64 = $Bytes.Length
    if ($Bytes.Length -gt 0) { $Response.OutputStream.Write($Bytes, 0, $Bytes.Length) }
}

function Send-Json($Response, [int]$Status, $Value) {
    $text = ConvertTo-JsonText $Value
    Send-Bytes $Response $Status 'application/json; charset=utf-8' ($Utf8.GetBytes($text))
}

function Send-Error($Response, [int]$Status, [string]$Message, [string]$Code = '', $Params = $null) {
    $body = [ordered]@{ error = $Message }
    if ($Code) { $body.code = $Code }
    if ($Params -and $Params.Count -gt 0) { $body.params = $Params }
    Send-Json $Response $Status $body
}

function Read-JsonBody($Request, [long]$MaxBytes = $MaxBodyBytes) {
    if ($Request.ContentLength64 -gt $MaxBytes) { throw [ApiError]::new(413, 'body_too_large', 'Anfrage ist zu groß.', @{}) }
    $reader = New-Object System.IO.StreamReader($Request.InputStream, $Utf8)
    try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
    if ($text.Length -gt $MaxBytes) { throw [ApiError]::new(413, 'body_too_large', 'Anfrage ist zu groß.', @{}) }
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    try {
        return $JsonParser.DeserializeObject($text)
    } catch {
        throw [ApiError]::new(400, 'invalid_json', 'Ungültiges JSON.', @{})
    }
}

function Read-JsonObject($Request, [long]$MaxBytes = $MaxBodyBytes) {
    $body = Read-JsonBody $Request $MaxBytes
    if (-not ($body -is [System.Collections.IDictionary])) { throw [ApiError]::new(400, 'expected_object', 'Es wird ein JSON-Objekt erwartet.', @{}) }
    return $body
}

function Test-Key($Dict, [string]$Key) {
    return ($Dict -is [System.Collections.IDictionary]) -and (@($Dict.Keys) -ccontains $Key)
}

function Get-Field($Dict, [string]$Key) {
    # Komma-Operator: sonst entpackt PowerShell ein Array mit einem Element zu einem Einzelwert
    if ((Test-Key $Dict $Key)) { return , $Dict[$Key] }
    return $null
}

function Test-IsList($Value) {
    return ($Value -is [System.Collections.IEnumerable]) -and -not ($Value -is [string]) -and -not ($Value -is [System.Collections.IDictionary])
}

function Get-QueryParam($Request, [string]$Name) {
    # Query-String selbst dekodieren (UTF-8), damit Umlaute in Pfaden sicher ankommen
    $raw = $Request.RawUrl
    $q = $raw.IndexOf('?')
    if ($q -lt 0) { return $null }
    foreach ($pair in $raw.Substring($q + 1).Split('&')) {
        if (-not $pair) { continue }
        $kv = $pair.Split([char[]]@('='), 2)
        $k = [Uri]::UnescapeDataString($kv[0].Replace('+', ' '))
        if ($k -ceq $Name) {
            if ($kv.Count -gt 1) { return [Uri]::UnescapeDataString($kv[1].Replace('+', ' ')) }
            return ''
        }
    }
    return $null
}

# ---------------------------------------------------------------- Pfade
function Get-NormPath([string]$Path) {
    # Vollständiger Pfad ohne abschließendes "\" (außer bei Laufwerks-Root)
    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetPathRoot($full)
    if ($full.Length -gt $root.Length) { $full = $full.TrimEnd('\', '/') }
    return $full
}

function Get-NormPathOrNull([string]$Path) {
    # Nur absolute Pfade (D:\… oder \\Server\Freigabe\…); relative würden sonst am Arbeitsordner des Servers hängen
    if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
    if ($Path -notmatch '^[A-Za-z]:[\\/]' -and $Path -notmatch '^\\\\[^\\]+\\[^\\]+') { return $null }
    try { return (Get-NormPath $Path) } catch { return $null }
}

function Test-SamePath([string]$A, [string]$B) {
    return [string]::Equals($A, $B, $IC)
}

function Test-PathInside([string]$Child, [string]$Parent) {
    # $true, wenn $Child gleich $Parent ist oder darin liegt
    $p = $Parent.TrimEnd('\')
    return (Test-SamePath $Child $p) -or $Child.StartsWith($p + '\', $IC)
}

function Get-RealCasePath([string]$Path) {
    # Liefert den Pfad in der Schreibweise, die auf der Festplatte steht
    try {
        $root = [IO.Path]::GetPathRoot($Path)
        $current = $root.ToUpperInvariant()
        if ($root.StartsWith('\\')) { $current = $root }
        $rest = $Path.Substring($root.Length).Split([char[]]@('\'), [StringSplitOptions]::RemoveEmptyEntries)
        foreach ($part in $rest) {
            $di = New-Object IO.DirectoryInfo($current)
            $match = $null
            foreach ($d in $di.EnumerateDirectories($part)) { $match = $d.Name; break }
            if (-not $match) { return $Path }
            $current = Join-Path $current $match
        }
        return $current
    } catch {
        return $Path
    }
}

function Test-NewFolderPath([string]$Raw) {
    # Prüft einen neu eingegebenen Ordnerpfad und liefert ihn normalisiert zurück
    $s = ([string]$Raw).Trim().Trim('"').Trim()
    if (-not $s) { throw [ApiError]::new(400, 'path_required', 'Bitte einen Pfad eingeben.', @{}) }
    if ($s -notmatch '^[A-Za-z]:[\\/]' -and $s -notmatch '^\\\\[^\\]+\\[^\\]+') {
        throw [ApiError]::new(400, 'path_not_absolute', 'Bitte einen vollständigen Pfad angeben, z. B. D:\Projekte\Mein Projekt.', @{})
    }
    try { $full = Get-NormPath $s } catch { throw [ApiError]::new(400, 'path_invalid_chars', 'Der Pfad enthält ungültige Zeichen.', @{}) }
    $root = [IO.Path]::GetPathRoot($full)
    if (Test-SamePath $full.TrimEnd('\') $root.TrimEnd('\')) {
        throw [ApiError]::new(400, 'path_is_drive', 'Ein ganzes Laufwerk (z. B. C:\) kann nicht hinzugefügt werden. Bitte einen Ordner darin wählen.', @{})
    }
    foreach ($f in $ForbiddenRoots) {
        if (Test-PathInside $full $f) { throw [ApiError]::new(400, 'path_system', 'Systemordner (Windows, Programme) können nicht hinzugefügt werden.', @{}) }
    }
    foreach ($w in $TooWideRoots) {
        if (Test-SamePath $full $w) { throw [ApiError]::new(400, 'path_too_wide', 'Dieser Ordner ist zu weit gefasst: Seine Unterordner sind ganze Benutzerordner, Laufwerke oder Programme. Bitte einen Ordner darin wählen.', @{}) }
    }
    if (-not [IO.Directory]::Exists($full)) { throw [ApiError]::new(404, 'folder_not_found', "Der Ordner »$full« wurde nicht gefunden.", @{ path = $full }) }
    return (Get-RealCasePath $full)
}

# Löschschutz: Systemordner, Benutzerordner (und alles darüber) sowie Dokumente, Desktop, AppData usw. darin
function Test-ProtectedPath([string]$Full) {
    foreach ($f in $ForbiddenRoots) { if (Test-PathInside $Full $f) { return $true } }
    foreach ($w in $TooWideRoots) { if (Test-SamePath $Full $w) { return $true } }
    $userDir = $env:USERPROFILE
    if (Test-PathInside $userDir $Full) { return $true }
    $parent = Split-Path -Parent $Full
    $leaf = Split-Path -Leaf $Full
    if ((Test-SamePath $parent $userDir) -and $leaf -like 'OneDrive*') { return $true }
    $inHome = (Test-SamePath $parent $userDir) -or
        ((Split-Path -Leaf $parent) -like 'OneDrive*' -and (Test-SamePath (Split-Path -Parent $parent) $userDir))
    return $inHome -and ($PersonalDirs -contains $leaf)
}

# ---------------------------------------------------------------- Datenmodell
function New-StringList { return , (New-Object System.Collections.Generic.List[string]) }

function New-EmptyProjectsDict {
    return , (New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::OrdinalIgnoreCase))
}

function New-EmptyModel {
    $roots = New-StringList
    $roots.Add($DefaultScanRoot)
    return @{
        settings = @{
            scanRoots   = $roots
            manualPaths = (New-StringList)
            hiddenPaths = (New-StringList)
            categories  = (New-Object System.Collections.Generic.List[object])
        }
        projects = (New-EmptyProjectsDict)
    }
}

function Get-PathListFromJson($Raw, [System.Collections.Generic.List[string]]$Target) {
    if (-not (Test-IsList $Raw)) { return }
    foreach ($p in $Raw) {
        if (-not ($p -is [string])) { continue }
        $n = Get-NormPathOrNull $p
        if (-not $n) { continue }
        $dupe = $false
        foreach ($e in $Target) { if (Test-SamePath $e $n) { $dupe = $true; break } }
        if (-not $dupe) { $Target.Add($n) }
    }
}

# Macht aus einem gelesenen JSON-Objekt (dashboard.json oder Import) das Modell.
# Wirft bei falschem Aufbau; einzelne ungültige Einträge werden still übergangen.
function ConvertTo-Model($obj) {
    $model = New-EmptyModel
    if (-not ($obj -is [System.Collections.IDictionary])) { throw 'Kein JSON-Objekt' }
    $p = Get-Field $obj 'projects'
    if ($null -ne $p -and -not ($p -is [System.Collections.IDictionary])) { throw 'Feld "projects" ist kein Objekt' }
    if ($p) {
        foreach ($k in $p.Keys) {
            $n = Get-NormPathOrNull ([string]$k)
            if ($n -and $p[$k] -is [System.Collections.IDictionary]) { $model.projects[$n] = $p[$k] }
        }
    }
    $s = Get-Field $obj 'settings'
    if ($s -is [System.Collections.IDictionary]) {
        if ((Test-Key $s 'scanRoots')) {
            $model.settings.scanRoots.Clear()   # leere Liste ist erlaubt
            Get-PathListFromJson (Get-Field $s 'scanRoots') $model.settings.scanRoots
        }
        Get-PathListFromJson (Get-Field $s 'manualPaths') $model.settings.manualPaths
        Get-PathListFromJson (Get-Field $s 'hiddenPaths') $model.settings.hiddenPaths
        $cats = Get-Field $s 'categories'
        if (Test-IsList $cats) {
            foreach ($c in $cats) {
                $name = ([string](Get-Field $c 'name')).Trim()
                $color = [string](Get-Field $c 'color')
                if (-not $name -or $name.Length -gt 40) { continue }
                if (Find-Category $model $name) { continue }
                if ($Palette -notcontains $color) { $color = $Palette[0] }
                $model.settings.categories.Add([ordered]@{ name = $name; color = $color })
                if ($model.settings.categories.Count -ge $MaxCategories) { break }
            }
        }
    }
    return $model
}

function New-UnreadableError([string]$Detail) {
    Write-Log "dashboard.json ist nicht lesbar: $Detail"
    return [ApiError]::new(500, 'data_unreadable', "Die Datendatei lässt sich gerade nicht lesen ($Detail). Es wurde nichts geändert.", @{ detail = $Detail })
}

# Fehlt die Datei, geht es mit leeren Daten los. Lässt sie sich gerade nicht lesen (z. B. von einem Virenscanner
# gesperrt), ist das ein Fehler: Mit leeren Daten weiterzumachen würde sie beim nächsten Speichern überschreiben.
function Read-Model {
    $text = $null
    for ($i = 0; $null -eq $text; $i++) {
        try {
            $text = [IO.File]::ReadAllText($DataFile, $Utf8)
        } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
            return (New-EmptyModel)
        } catch {
            if ($i -ge 5) { throw (New-UnreadableError $_.Exception.GetBaseException().Message) }
            Start-Sleep -Milliseconds 100
        }
    }
    try {
        return (ConvertTo-Model ($JsonParser.DeserializeObject($text)))
    } catch {
        $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $backup = "$DataFile.bak-$stamp"
        try {
            Move-Item -LiteralPath $DataFile -Destination $backup -Force
            Write-Log "dashboard.json war fehlerhaft ($($_.Exception.Message)), gesichert als $backup"
        } catch {
            throw (New-UnreadableError $_.Exception.GetBaseException().Message)
        }
        return (New-EmptyModel)
    }
}

$DataVersion = 2

# Inhalt von dashboard.json (auch für den Export)
function Get-ModelDoc($Model) {
    $sorted = [ordered]@{}
    foreach ($k in ($Model.projects.Keys | Sort-Object)) { $sorted[$k] = $Model.projects[$k] }
    return [ordered]@{
        version  = $DataVersion
        settings = [ordered]@{
            scanRoots   = [string[]]$Model.settings.scanRoots.ToArray()
            manualPaths = [string[]]$Model.settings.manualPaths.ToArray()
            hiddenPaths = [string[]]$Model.settings.hiddenPaths.ToArray()
            categories  = [object[]]$Model.settings.categories.ToArray()
        }
        projects = $sorted
    }
}

# Vor dem ersten Speichern des Tages den bisherigen Stand aufheben
function Save-DailyBackup {
    $target = Join-Path $DataDir "dashboard.auto-$(Get-Date -Format 'yyyyMMdd').json"
    if ([IO.File]::Exists($target) -or -not [IO.File]::Exists($DataFile)) { return }
    try {
        [IO.File]::Copy($DataFile, $target)
        $old = @([IO.Directory]::GetFiles($DataDir, 'dashboard.auto-*') | Sort-Object -Descending | Select-Object -Skip $AutoBackupsKept)
        foreach ($f in $old) { try { [IO.File]::Delete($f) } catch { } }
    } catch {
        Write-Log "Tägliche Sicherung nicht möglich: $($_.Exception.Message)"
    }
}

function Save-Model($Model) {
    $json = ConvertTo-Json -InputObject (Get-ModelDoc $Model) -Depth 10
    Save-DailyBackup
    $tmp = "$DataFile.tmp"
    [IO.File]::WriteAllText($tmp, $json, $Utf8)
    if (Test-Path -LiteralPath $DataFile) {
        try {
            [IO.File]::Replace($tmp, $DataFile, $null)
        } catch {
            # Fallback, falls Replace z. B. durch einen Virenscanner blockiert wird
            [IO.File]::Copy($tmp, $DataFile, $true)
            [IO.File]::Delete($tmp)
        }
    } else {
        [IO.File]::Move($tmp, $DataFile)
    }
}

function Find-Category($Model, [string]$Name) {
    if ([string]::IsNullOrWhiteSpace($Name)) { return $null }
    foreach ($c in $Model.settings.categories) {
        if ([string]::Equals([string]$c.name, $Name.Trim(), $IC)) { return $c }
    }
    return $null
}

function Find-InList([System.Collections.Generic.List[string]]$List, [string]$Path) {
    for ($i = 0; $i -lt $List.Count; $i++) { if (Test-SamePath $List[$i] $Path) { return $i } }
    return -1
}

function Get-SettingsView($Model) {
    return [ordered]@{
        scanRoots   = [string[]]$Model.settings.scanRoots.ToArray()
        manualPaths = [string[]]$Model.settings.manualPaths.ToArray()
        hiddenPaths = [string[]]$Model.settings.hiddenPaths.ToArray()
        categories  = [object[]]$Model.settings.categories.ToArray()
        palette     = [string[]]$Palette
        defaultScanRoot = $DefaultScanRoot
    }
}

# ---------------------------------------------------------------- Projektliste bilden
function Get-ProjectEntries($Model, [bool]$IncludeHidden) {
    # Liefert @{ entries = Liste von @{path,name,source,missing,hidden}; warnings = Liste }
    $entries  = New-Object System.Collections.Generic.List[object]
    $warnings = New-Object System.Collections.Generic.List[string]
    $warnItems = New-Object System.Collections.Generic.List[object]   # dieselben Warnungen mit Code (zum Übersetzen)
    $seen     = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $hidden   = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($h in $Model.settings.hiddenPaths) { [void]$hidden.Add($h) }

    foreach ($root in $Model.settings.scanRoots) {
        if (-not [IO.Directory]::Exists($root)) {
            $warnings.Add("Scan-Ordner nicht erreichbar: $root")
            $warnItems.Add([ordered]@{ code = 'scan_root_unreachable'; path = $root })
            continue
        }
        try {
            foreach ($dir in ([IO.DirectoryInfo]$root).EnumerateDirectories()) {
                # Versteckte Ordner und Ordner, die mit "." beginnen, nicht anzeigen
                if ($dir.Attributes -band [IO.FileAttributes]::Hidden) { continue }
                if ($dir.Name.StartsWith('.')) { continue }
                $path = $dir.FullName.TrimEnd('\')
                if (-not $seen.Add($path)) { continue }
                $isHidden = $hidden.Contains($path)
                if ($isHidden -and -not $IncludeHidden) { continue }
                $entries.Add(@{ path = $path; name = $dir.Name; source = 'scan'; missing = $false; hidden = $isHidden; root = $root })
            }
        } catch {
            $warnings.Add("Scan-Ordner konnte nicht gelesen werden: $root")
            $warnItems.Add([ordered]@{ code = 'scan_root_unreadable'; path = $root })
        }
    }
    foreach ($path in $Model.settings.manualPaths) {
        if (-not $seen.Add($path)) { continue }
        $isHidden = $hidden.Contains($path)
        if ($isHidden -and -not $IncludeHidden) { continue }
        $entries.Add(@{
            path    = $path
            name    = (Split-Path -Leaf $path)
            source  = 'manual'
            missing = -not [IO.Directory]::Exists($path)
            hidden  = $isHidden
            root    = $null
        })
    }
    return @{ entries = $entries; warnings = $warnings; warnItems = $warnItems }
}

function Resolve-Project($Model, $RawId) {
    # Liefert den Eintrag aus der aktuellen Projektliste (inkl. ausgeblendeter) oder wirft 404.
    # So werden nie beliebige vom Client gelieferte Pfade verwendet.
    if (-not ($RawId -is [string])) { throw [ApiError]::new(400, 'project_id_missing', 'Projekt-ID fehlt.', @{}) }
    $id = $null
    if ($RawId -match '^[A-Za-z]:\\' -or $RawId -match '^\\\\[^\\]+\\') { $id = Get-NormPathOrNull $RawId }
    if ($id) {
        foreach ($e in (Get-ProjectEntries $Model $true).entries) {
            if (Test-SamePath $e.path $id) { return $e }
        }
    }
    throw [ApiError]::new(404, 'project_not_found', 'Projekt wurde nicht gefunden. Bitte „Aktualisieren“ klicken.', @{})
}

# ---------------------------------------------------------------- "Zuletzt geändert"
$script:LmCache = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::OrdinalIgnoreCase)

function Get-LastModified([string]$ProjectDir) {
    $root = [IO.DirectoryInfo]$ProjectDir
    $bestTicks = [long]-1
    $bestFile = $null
    $count = 0
    $stop = $false
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $stack = New-Object System.Collections.Generic.Stack[System.IO.DirectoryInfo]
    $stack.Push($root)
    while ($stack.Count -gt 0 -and -not $stop) {
        $dir = $stack.Pop()
        try {
            foreach ($f in $dir.EnumerateFiles()) {
                $t = $f.LastWriteTimeUtc.Ticks
                if ($t -gt $bestTicks) { $bestTicks = $t; $bestFile = $f.FullName }
                $count++
                if ($count -ge $ScanMaxEntries -or ($count % 256 -eq 0 -and $sw.ElapsedMilliseconds -ge $ScanMaxMs)) { $stop = $true; break }
            }
        } catch { }
        if ($stop) { break }
        try {
            foreach ($d in $dir.EnumerateDirectories()) {
                $count++
                if ($ExcludedDirNames.Contains($d.Name)) { continue }
                if ($ExcludedFullPaths.Contains($d.FullName.TrimEnd('\'))) { continue }
                # Verknüpfungen/Junctions nicht verfolgen (Schleifengefahr)
                if ($d.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
                $stack.Push($d)
            }
        } catch { }
        if ($sw.ElapsedMilliseconds -ge $ScanMaxMs) { $stop = $true }
    }
    if ($bestTicks -lt 0) {
        return @{ time = (Get-IsoUtc $root.LastWriteTimeUtc); file = $null; partial = $stop }
    }
    $rel = $bestFile.Substring($root.FullName.TrimEnd('\').Length).TrimStart('\')
    return @{ time = (Get-IsoUtc ([datetime]::new($bestTicks, [DateTimeKind]::Utc))); file = $rel; partial = $stop }
}

function Get-LastModifiedCached([string]$ProjectDir, [bool]$Force) {
    $now = [datetime]::UtcNow
    if (-not $Force -and $script:LmCache.ContainsKey($ProjectDir)) {
        $c = $script:LmCache[$ProjectDir]
        if (($now - $c.at).TotalSeconds -lt $CacheTtlSec) { return $c }
    }
    $r = Get-LastModified $ProjectDir
    $r.at = $now
    $script:LmCache[$ProjectDir] = $r
    return $r
}

# ---------------------------------------------------------------- Metadaten
function Get-CleanLinks($Raw) {
    $list = New-Object System.Collections.Generic.List[object]
    if (Test-IsList $Raw) {
        foreach ($l in $Raw) {
            $url = [string](Get-Field $l 'url')
            if (-not (Test-LinkUrl $url)) { continue }
            $title = [string](Get-Field $l 'title')
            $list.Add([ordered]@{ title = $title; url = $url })
        }
    }
    return , $list.ToArray()
}

# Gespeicherte To-dos in Form bringen: nur Einträge mit Text, done nur bei echtem true, due nur bei gültigem Datum
function Get-CleanTodos($Raw) {
    $list = New-Object System.Collections.Generic.List[object]
    if (Test-IsList $Raw) {
        foreach ($t in $Raw) {
            if (-not ($t -is [System.Collections.IDictionary])) { continue }
            $text = Get-Field $t 'text'
            if (-not ($text -is [string]) -or [string]::IsNullOrWhiteSpace($text)) { continue }
            $done = Get-Field $t 'done'
            $item = [ordered]@{ text = $text; done = (($done -is [bool]) -and $done) }
            $due = Get-Field $t 'due'
            if ($null -ne $due -and (Test-Deadline $due)) { $item.due = $due }
            $list.Add($item)
        }
    }
    return , $list.ToArray()
}

function Test-LinkUrl([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Url) -or $Url.Length -gt 2048) { return $false }
    return ($Url -match '^(?i)(https?://\S+|file:[^\r\n\t]+)$')
}

function Test-WebUrl([string]$Url) {
    if ([string]::IsNullOrWhiteSpace($Url) -or $Url.Length -gt 2048) { return $false }
    return ($Url -match '^(?i)https?://[^\s/]+\S*$')
}

function Test-Deadline($Value) {
    if ($null -eq $Value) { return $true }
    if (-not ($Value -is [string]) -or $Value -notmatch '^\d{4}-\d{2}-\d{2}$') { return $false }
    $d = [datetime]::MinValue
    return [datetime]::TryParseExact($Value, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None, [ref]$d)
}

function Get-CleanStart($Raw) {
    # Gespeichertes Startziel in Form bringen (ohne Dateiprüfung), sonst $null
    if (-not ($Raw -is [System.Collections.IDictionary])) { return $null }
    $type = [string](Get-Field $Raw 'type')
    $value = Get-Field $Raw 'value'
    if (-not ($value -is [string]) -or -not $value) { return $null }
    if ($type -eq 'file' -or $type -eq 'url') { return [ordered]@{ type = $type; value = $value } }
    return $null
}

function Get-StartKey($Start) {
    if ($null -eq $Start) { return '' }
    return ('{0}|{1}' -f $Start.type, $Start.value)
}

function Resolve-StartFile([string]$ProjectPath, [string]$Rel) {
    # Liefert den vollen Pfad der Startdatei, wenn sie innerhalb des Projektordners liegt, sonst $null
    if ([string]::IsNullOrWhiteSpace($Rel)) { return $null }
    $r = $Rel.Trim().Trim('"').Replace('/', '\')
    if ([IO.Path]::IsPathRooted($r) -or $r.StartsWith('\')) { return $null }
    if ($r -match '(^|\\)\.\.(\\|$)') { return $null }
    try { $full = [IO.Path]::GetFullPath((Join-Path $ProjectPath $r)) } catch { return $null }
    if (-not $full.StartsWith($ProjectPath.TrimEnd('\') + '\', $IC)) { return $null }
    return $full
}

function Get-StoredMeta($Model, [string]$Id) {
    # Gespeicherte Werte lesen, ungültige durch Standardwerte ersetzen
    $e = $null
    if ($Model.projects.ContainsKey($Id)) { $e = $Model.projects[$Id] }
    $status   = [string](Get-Field $e 'status')
    $priority = [string](Get-Field $e 'priority')
    $deadline = Get-Field $e 'deadline'
    $notes    = Get-Field $e 'notes'
    $desc     = Get-Field $e 'description'
    if ($ValidStatus -notcontains $status) { $status = 'idee' }
    if ($ValidPriority -notcontains $priority) { $priority = 'mittel' }
    if (-not (Test-Deadline $deadline)) { $deadline = $null }
    if (-not ($notes -is [string])) { $notes = '' }
    if (-not ($desc -is [string])) { $desc = '' }
    $cat = Find-Category $Model ([string](Get-Field $e 'category'))
    return [ordered]@{
        category    = $(if ($cat) { [string]$cat.name } else { $null })
        description = $desc
        status      = $status
        priority    = $priority
        deadline    = $deadline
        notes       = $notes
        links       = (Get-CleanLinks (Get-Field $e 'links'))
        todos       = (Get-CleanTodos (Get-Field $e 'todos'))
        pinned      = ((Get-Field $e 'pinned') -is [bool] -and (Get-Field $e 'pinned'))
        start       = (Get-CleanStart (Get-Field $e 'start'))
        updatedAt   = (Get-Field $e 'updatedAt')
    }
}

# $CachedOnly: "Zuletzt geändert" nicht neu ermitteln, nur aus dem Cache nehmen (schneller erster Aufruf).
# Fehlt der Wert dort, ist lastModifiedPending gesetzt und das Fenster fragt ihn danach einzeln ab.
function Get-ProjectView($Model, $Entry, [bool]$Force = $false, [bool]$CachedOnly = $false) {
    $meta = Get-StoredMeta $Model $Entry.path
    $lmTime = $null; $lmFile = $null; $lmPartial = $false; $lmPending = $false
    if (-not $Entry.missing) {
        if ($CachedOnly -and -not $script:LmCache.ContainsKey($Entry.path)) {
            $lmPending = $true
        } else {
            $lm = $(if ($CachedOnly) { $script:LmCache[$Entry.path] } else { Get-LastModifiedCached $Entry.path $Force })
            $lmTime = $lm.time; $lmFile = $lm.file; $lmPartial = [bool]$lm.partial
        }
    }
    $startExists = $false
    if ($meta.start -and -not $Entry.missing) {
        if ($meta.start.type -eq 'url') { $startExists = $true }
        else {
            $f = Resolve-StartFile $Entry.path $meta.start.value
            $startExists = [bool]($f -and [IO.File]::Exists($f))
        }
    }
    return [ordered]@{
        id               = $Entry.path
        name             = $Entry.name
        path             = $Entry.path
        source           = $Entry.source
        missing          = [bool]$Entry.missing
        hidden           = [bool]$Entry.hidden
        isDashboard      = (Test-SamePath $Entry.path $DashDir)
        category         = $meta.category
        description      = $meta.description
        start            = $meta.start
        startExists      = $startExists
        lastModified     = $lmTime
        lastModifiedFile = $lmFile
        lastModifiedPartial = $lmPartial
        lastModifiedPending = $lmPending
        status           = $meta.status
        priority         = $meta.priority
        deadline         = $meta.deadline
        notes            = $meta.notes
        links            = $meta.links
        todos            = $meta.todos
        pinned           = $meta.pinned
    }
}

# ---------------------------------------------------------------- VS Code finden
function Find-VSCode {
    $candidates = New-Object System.Collections.Generic.List[string]
    foreach ($base in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($base) { $candidates.Add((Join-Path $base 'Programs\Microsoft VS Code\Code.exe')); $candidates.Add((Join-Path $base 'Microsoft VS Code\Code.exe')) }
    }
    foreach ($key in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Code.exe',
                       'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\Code.exe')) {
        try { $v = (Get-ItemProperty -LiteralPath $key -ErrorAction Stop).'(default)'; if ($v) { $candidates.Add($v.Trim('"')) } } catch { }
    }
    $cmd = Get-Command 'code' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) {
        # ...\Microsoft VS Code\bin\code.cmd -> ...\Microsoft VS Code\Code.exe
        $candidates.Add((Join-Path (Split-Path -Parent (Split-Path -Parent $cmd.Source)) 'Code.exe'))
    }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c }
    }
    if ($cmd) { return $cmd.Source }   # Fallback: code.cmd
    return $null
}

# ---------------------------------------------------------------- API: Projekte lesen
function Invoke-GetProjects($Request, $Response) {
    $includeHidden = (Get-QueryParam $Request 'hidden') -eq '1'
    $force = (Get-QueryParam $Request 'refresh') -eq '1'
    $quick = (Get-QueryParam $Request 'quick') -eq '1'
    $model = Read-Model
    # Noch nie etwas gespeichert (oder Datei war kaputt): Fenster zeigt die Ersteinrichtung
    $firstRun = -not [IO.File]::Exists($DataFile)
    $res = Get-ProjectEntries $model $includeHidden
    $list = New-Object System.Collections.Generic.List[object]
    foreach ($e in $res.entries) { $list.Add((Get-ProjectView $model $e $force $quick)) }
    # Anzahl ausgeblendeter Projekte, damit der Schalter in der Seitenleiste sie nennen kann
    $hiddenCount = 0
    if (-not $includeHidden) {
        foreach ($e in (Get-ProjectEntries $model $true).entries) { if ($e.hidden) { $hiddenCount++ } }
    } else {
        foreach ($e in $res.entries) { if ($e.hidden) { $hiddenCount++ } }
    }
    $out = [ordered]@{
        projects    = $list.ToArray()
        warnings    = [string[]]$res.warnings.ToArray()
        warningItems = [object[]]$res.warnItems.ToArray()
        hiddenCount = $hiddenCount
        firstRun    = $firstRun
        settings    = (Get-SettingsView $model)
    }
    # Die Datei war kaputt und liegt jetzt als Sicherung daneben
    if ($firstRun) {
        $broken = @([IO.Directory]::GetFiles($DataDir, 'dashboard.json.bak-*') | Sort-Object -Descending)
        if ($broken.Count) { $out['brokenFile'] = Split-Path -Leaf $broken[0] }
    }
    Send-Json $Response 200 $out
}

# ---------------------------------------------------------------- API: Projekt anlegen
function Test-FolderName([string]$Name) {
    # Liefert $null, wenn der Name als Windows-Ordnername taugt, sonst @{ code; text }
    if ([string]::IsNullOrWhiteSpace($Name)) { return @{ code = 'name_empty'; text = 'Bitte einen Projektnamen eingeben.' } }
    if ($Name.Length -gt 100) { return @{ code = 'name_long'; text = 'Der Name darf höchstens 100 Zeichen lang sein.' } }
    if ($Name -match '[<>:"/\\|?*\x00-\x1F]') { return @{ code = 'name_chars'; text = 'Diese Zeichen sind nicht erlaubt: < > : " / \ | ? *' } }
    if ($Name.StartsWith('.')) { return @{ code = 'name_dot'; text = 'Der Name darf nicht mit einem Punkt beginnen (solche Ordner werden ausgeblendet).' } }
    if ($Name.EndsWith('.') -or $Name.EndsWith(' ')) { return @{ code = 'name_end'; text = 'Der Name darf nicht mit Punkt oder Leerzeichen enden.' } }
    if ($Name -match '^(?i)(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$') { return @{ code = 'name_reserved'; text = 'Dieser Name ist unter Windows reserviert.' } }
    return $null
}

function Invoke-CreateProject($Request, $Response) {
    $body = Read-JsonObject $Request
    $rawName = Get-Field $body 'name'
    if ($null -ne $rawName -and -not ($rawName -is [string])) { throw [ApiError]::new(400, 'name_not_text', 'Der Name muss Text sein.', @{}) }
    $name = ([string]$rawName).Trim()
    $problem = Test-FolderName $name
    if ($problem) { throw [ApiError]::new(400, $problem.code, $problem.text, @{}) }

    $model = Read-Model
    if ($model.settings.scanRoots.Count -eq 0) {
        throw [ApiError]::new(400, 'no_scan_root', 'Es ist kein Scan-Ordner eingerichtet. Bitte zuerst in den Einstellungen einen hinzufügen.', @{})
    }
    # Ziel-Scan-Ordner: angegeben (muss in der Liste stehen) oder der erste
    $root = $model.settings.scanRoots[0]
    $rawRoot = Get-Field $body 'root'
    if ($rawRoot -is [string] -and $rawRoot) {
        $n = Get-NormPathOrNull $rawRoot
        $idx = if ($n) { Find-InList $model.settings.scanRoots $n } else { -1 }
        if ($idx -lt 0) { throw [ApiError]::new(400, 'scan_root_unknown', 'Dieser Scan-Ordner ist nicht eingerichtet.', @{}) }
        $root = $model.settings.scanRoots[$idx]
    }
    if (-not [IO.Directory]::Exists($root)) { throw [ApiError]::new(404, 'scan_root_unreachable', "Der Scan-Ordner »$root« ist nicht erreichbar.", @{ path = $root }) }

    $full = [IO.Path]::GetFullPath((Join-Path $root $name))
    # Sicherheitsnetz: Der neue Ordner muss direkt im Scan-Ordner liegen
    if (-not (Test-SamePath ([IO.Path]::GetDirectoryName($full)) $root.TrimEnd('\'))) {
        throw [ApiError]::new(400, 'name_invalid', 'Ungültiger Projektname.', @{})
    }
    if (Test-Path -LiteralPath $full) {
        throw [ApiError]::new(409, 'folder_exists', "Ein Ordner »$name« existiert bereits in »$root«.", @{ name = $name; root = $root })
    }
    # Von einem früheren Ordner gleichen Namens können noch Angaben da sein: nicht still übernehmen
    if ($model.projects.ContainsKey($full)) {
        $m = Get-StoredMeta $model $full
        $blank = -not ($m.category -or $m.description.Trim() -or $m.notes.Trim() -or $m.deadline -or $m.start -or $m.pinned -or @($m.links).Count -or @($m.todos).Count) -and
            $m.status -eq 'idee' -and $m.priority -eq 'mittel'
        $choice = [string](Get-Field $body 'oldData')
        if (-not $blank -and @('keep', 'discard') -cnotcontains $choice) {
            throw [ApiError]::new(409, 'old_data', "Zu »$name« gibt es noch Angaben von einem früheren Ordner.", @{ name = $name })
        }
        if (-not $blank -and $choice -ceq 'discard') {
            [void]$model.projects.Remove($full)
            Save-Model $model
        }
    }
    try {
        [void][IO.Directory]::CreateDirectory($full)
    } catch {
        Write-Log "Ordner konnte nicht angelegt werden ($full): $($_.Exception.Message)"
        throw [ApiError]::new(500, 'create_failed', "Der Ordner konnte nicht angelegt werden: $($_.Exception.Message)", @{ detail = $_.Exception.Message })
    }
    Write-Log "Projekt angelegt: $full"
    $entry = Resolve-Project $model $full
    Send-Json $Response 201 (Get-ProjectView $model $entry $true)
}

# ---------------------------------------------------------------- API: Metadaten speichern
function Invoke-PutProject($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    $id = $entry.path
    $cur = Get-StoredMeta $model $id

    $status = $cur.status
    if ((Test-Key $body 'status')) {
        $status = [string]$body['status']
        if ($ValidStatus -notcontains $status) { throw [ApiError]::new(400, 'invalid_status', 'Ungültiger Status. Erlaubt: idee, aktiv, pausiert, fertig.', @{}) }
    }
    $priority = $cur.priority
    if ((Test-Key $body 'priority')) {
        $priority = [string]$body['priority']
        if ($ValidPriority -notcontains $priority) { throw [ApiError]::new(400, 'invalid_priority', 'Ungültige Priorität. Erlaubt: hoch, mittel, niedrig.', @{}) }
    }
    $deadline = $cur.deadline
    if ((Test-Key $body 'deadline')) {
        $deadline = $body['deadline']
        if ($deadline -is [string] -and $deadline -eq '') { $deadline = $null }
        if (-not (Test-Deadline $deadline)) { throw [ApiError]::new(400, 'invalid_deadline', 'Ungültige Deadline. Erwartet: null oder JJJJ-MM-TT.', @{}) }
    }
    $notes = $cur.notes
    if ((Test-Key $body 'notes')) {
        $notes = $body['notes']
        if ($null -eq $notes) { $notes = '' }
        if (-not ($notes -is [string])) { throw [ApiError]::new(400, 'notes_not_text', 'Notizen müssen Text sein.', @{}) }
        if ($notes.Length -gt 20000) { throw [ApiError]::new(400, 'notes_too_long', 'Notizen dürfen höchstens 20.000 Zeichen lang sein.', @{ max = 20000 }) }
    }
    $description = $cur.description
    if ((Test-Key $body 'description')) {
        $description = $body['description']
        if ($null -eq $description) { $description = '' }
        if (-not ($description -is [string])) { throw [ApiError]::new(400, 'desc_not_text', 'Die Beschreibung muss Text sein.', @{}) }
        $description = ($description -replace '[\r\n\t]+', ' ').Trim()
        if ($description.Length -gt 200) { throw [ApiError]::new(400, 'desc_too_long', 'Die Beschreibung darf höchstens 200 Zeichen lang sein.', @{ max = 200 }) }
    }
    $category = $cur.category
    if ((Test-Key $body 'category')) {
        $raw = $body['category']
        if ($null -eq $raw -or ($raw -is [string] -and $raw.Trim() -eq '')) {
            $category = $null
        } elseif ($raw -is [string]) {
            $c = Find-Category $model $raw
            if (-not $c) { throw [ApiError]::new(400, 'category_unknown', "Die Kategorie »$raw« gibt es nicht.", @{ name = $raw }) }
            $category = [string]$c.name
        } else {
            throw [ApiError]::new(400, 'category_not_text', 'Die Kategorie muss Text oder null sein.', @{})
        }
    }
    $links = $cur.links
    if ((Test-Key $body 'links')) {
        $raw = $body['links']
        if ($null -eq $raw) { $raw = @() }
        if (-not (Test-IsList $raw)) { throw [ApiError]::new(400, 'links_not_list', 'Links müssen eine Liste sein.', @{}) }
        $clean = New-Object System.Collections.Generic.List[object]
        foreach ($l in $raw) {
            if (-not ($l -is [System.Collections.IDictionary])) { throw [ApiError]::new(400, 'link_needs_fields', 'Jeder Link braucht Titel und URL.', @{}) }
            $url = Get-Field $l 'url'
            $title = Get-Field $l 'title'
            if ($null -eq $title) { $title = '' }
            if (-not ($url -is [string]) -or -not ($title -is [string])) { throw [ApiError]::new(400, 'link_fields_not_text', 'Titel und URL müssen Text sein.', @{}) }
            $url = $url.Trim(); $title = $title.Trim()
            if (-not (Test-LinkUrl $url)) { throw [ApiError]::new(400, 'link_invalid', "Ungültige URL »$url«. Erlaubt sind http://, https:// und file:.", @{ url = $url }) }
            if ($title.Length -gt 200) { throw [ApiError]::new(400, 'link_title_too_long', 'Link-Titel dürfen höchstens 200 Zeichen lang sein.', @{ max = 200 }) }
            $clean.Add([ordered]@{ title = $title; url = $url })
        }
        if ($clean.Count -gt 30) { throw [ApiError]::new(400, 'links_too_many', 'Höchstens 30 Links pro Projekt.', @{ max = 30 }) }
        $links = $clean.ToArray()
    }
    $todos = $cur.todos
    if ((Test-Key $body 'todos')) {
        $raw = $body['todos']
        if ($null -eq $raw) { $raw = @() }
        if (-not (Test-IsList $raw)) { throw [ApiError]::new(400, 'todos_not_list', 'To-dos müssen eine Liste sein.', @{}) }
        $clean = New-Object System.Collections.Generic.List[object]
        foreach ($t in $raw) {
            if (-not ($t -is [System.Collections.IDictionary])) { throw [ApiError]::new(400, 'todo_invalid', 'Jedes To-do braucht einen Text und „done“ (true/false).', @{}) }
            $text = Get-Field $t 'text'
            $done = Get-Field $t 'done'
            if ($null -eq $done) { $done = $false }
            if (-not ($text -is [string]) -or -not ($done -is [bool])) { throw [ApiError]::new(400, 'todo_invalid', 'Jedes To-do braucht einen Text und „done“ (true/false).', @{}) }
            $text = ($text -replace '[\r\n\t]+', ' ').Trim()
            if ($text -eq '') { throw [ApiError]::new(400, 'todo_empty', 'Ein To-do darf nicht leer sein.', @{}) }
            if ($text.Length -gt 300) { throw [ApiError]::new(400, 'todo_too_long', 'Ein To-do darf höchstens 300 Zeichen lang sein.', @{ max = 300 }) }
            $item = [ordered]@{ text = $text; done = $done }
            $due = Get-Field $t 'due'
            if ($null -ne $due -and -not ($due -is [string] -and $due -eq '')) {
                if (-not (Test-Deadline $due)) { throw [ApiError]::new(400, 'todo_due_invalid', 'Ungültiges Datum bei einem To-do. Erwartet: null oder JJJJ-MM-TT.', @{}) }
                $item.due = $due
            }
            $clean.Add($item)
        }
        if ($clean.Count -gt 200) { throw [ApiError]::new(400, 'todos_too_many', 'Höchstens 200 To-dos pro Projekt.', @{ max = 200 }) }
        $todos = $clean.ToArray()
    }
    $pinned = $cur.pinned
    if ((Test-Key $body 'pinned')) {
        $pinned = $body['pinned']
        if (-not ($pinned -is [bool])) { throw [ApiError]::new(400, 'pinned_not_bool', '„pinned“ muss true oder false sein.', @{}) }
    }
    $start = $cur.start
    if ((Test-Key $body 'start')) {
        $raw = $body['start']
        $new = $null
        if ($null -ne $raw) {
            if (-not ($raw -is [System.Collections.IDictionary])) { throw [ApiError]::new(400, 'start_format', 'Startziel: ungültiges Format.', @{}) }
            $type = [string](Get-Field $raw 'type')
            $value = Get-Field $raw 'value'
            if (-not ($value -is [string])) { throw [ApiError]::new(400, 'start_value_not_text', 'Startziel: Wert muss Text sein.', @{}) }
            $value = $value.Trim()
            if ($type -eq 'none' -or ($type -ne 'url' -and $type -ne 'file' -and $value -eq '')) {
                $new = $null
            } elseif ($type -eq 'url') {
                if (-not (Test-WebUrl $value)) { throw [ApiError]::new(400, 'start_url_invalid', 'Startziel: Bitte eine Webadresse mit http:// oder https:// angeben.', @{}) }
                $new = [ordered]@{ type = 'url'; value = $value }
            } elseif ($type -eq 'file') {
                $value = $value.Trim('"').Trim().Replace('/', '\')
                if ($value.StartsWith('.\')) { $value = $value.Substring(2) }
                if ([IO.Path]::IsPathRooted($value) -and -not $value.StartsWith('\')) {
                    # Absoluter Pfad: nur erlaubt, wenn er im Projektordner liegt -> relativ speichern
                    $abs = Get-NormPathOrNull $value
                    if (-not $abs -or -not $abs.StartsWith($id.TrimEnd('\') + '\', $IC)) {
                        throw [ApiError]::new(400, 'start_outside_project', 'Startziel: Die Datei muss innerhalb des Projektordners liegen.', @{})
                    }
                    $value = $abs.Substring($id.TrimEnd('\').Length + 1)
                }
                if (-not $value) { throw [ApiError]::new(400, 'start_file_required', 'Startziel: Bitte eine Datei im Projekt angeben.', @{}) }
                $new = [ordered]@{ type = 'file'; value = $value }
            } else {
                throw [ApiError]::new(400, 'start_type_invalid', 'Startziel: Typ muss file, url oder none sein.', @{})
            }
        }
        # Nur prüfen, wenn sich das Startziel geändert hat (sonst blockiert eine inzwischen
        # gelöschte Startdatei jedes Speichern)
        if ((Get-StartKey $new) -ne (Get-StartKey $cur.start)) {
            if ($new -and $new.type -eq 'file') {
                if ($entry.missing) { throw [ApiError]::new(400, 'start_project_missing', 'Der Projektordner fehlt, eine Startdatei kann nicht geprüft werden.', @{}) }
                $rel = [string]$new.value
                if ([IO.Path]::IsPathRooted($rel) -or $rel.StartsWith('\') -or $rel -match '(^|\\)\.\.(\\|$)') {
                    throw [ApiError]::new(400, 'start_outside_project', 'Startziel: Die Datei muss innerhalb des Projektordners liegen.', @{})
                }
                $full = Resolve-StartFile $id $rel
                if (-not $full) { throw [ApiError]::new(400, 'start_outside_project', 'Startziel: Die Datei muss innerhalb des Projektordners liegen.', @{}) }
                if (-not [IO.File]::Exists($full)) { throw [ApiError]::new(400, 'start_file_missing', "Startziel: Die Datei »$rel« gibt es im Projekt nicht.", @{ file = $rel }) }
                $new.value = $full.Substring($id.TrimEnd('\').Length + 1)
            }
            $start = $new
        }
    }

    $stored = [ordered]@{
        category    = $category
        description = $description
        status      = $status
        priority    = $priority
        deadline    = $deadline
        notes       = $notes
        links       = [object[]]$links
        todos       = [object[]]$todos
        start       = $start
        updatedAt   = (Get-IsoUtc ([datetime]::UtcNow))
    }
    if ($pinned) { $stored.pinned = $true }
    if ($model.projects.ContainsKey($id)) { [void]$model.projects.Remove($id) }
    $model.projects[$id] = $stored
    Save-Model $model
    Write-Log "Gespeichert: $id"
    Send-Json $Response 200 (Get-ProjectView $model $entry)
}

# ---------------------------------------------------------------- API: Löschen (Papierkorb)
function Get-FolderSize([string]$Path) {
    $total = [long]0
    $stack = New-Object System.Collections.Generic.Stack[System.IO.DirectoryInfo]
    $stack.Push([IO.DirectoryInfo]$Path)
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        try { foreach ($f in $dir.EnumerateFiles()) { $total += $f.Length } } catch { }
        try {
            foreach ($d in $dir.EnumerateDirectories()) {
                if (-not ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $stack.Push($d) }
            }
        } catch { }
    }
    return $total
}

function Get-RecycleBinLimit([string]$Path) {
    # Liefert die maximale Papierkorbgröße des Laufwerks in Bytes, 0 = Papierkorb aus, -1 = unbekannt
    try {
        $drive = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($Path)).TrimEnd('\')
        $vol = Get-CimInstance Win32_Volume -Filter "DriveLetter='$drive'" -ErrorAction Stop
        $guid = [regex]::Match([string]$vol.DeviceID, '\{[0-9A-Fa-f-]+\}').Value
        $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\$guid"
        $p = Get-ItemProperty -LiteralPath $key -ErrorAction Stop
        if ($p.PSObject.Properties['NukeOnDelete'] -and $p.NukeOnDelete -eq 1) { return [long]0 }
        if ($p.PSObject.Properties['MaxCapacity']) { return [long]$p.MaxCapacity * 1MB }
    } catch { }
    return [long]-1
}

function Invoke-DeleteProject($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    $full = $entry.path
    if ($entry.source -ne 'scan') {
        throw [ApiError]::new(403, 'delete_manual', 'Manuell hinzugefügte Projekte werden nicht gelöscht, nur aus dem Dashboard entfernt.', @{})
    }
    if (Test-SamePath $full $DashDir) { throw [ApiError]::new(403, 'delete_self', 'Das Dashboard kann sich nicht selbst löschen.', @{}) }
    # Sicherheitsnetz: Der Ordner muss direkt in einem eingerichteten Scan-Ordner liegen
    $parent = [IO.Path]::GetDirectoryName($full)
    if ((Find-InList $model.settings.scanRoots $parent) -lt 0) { throw [ApiError]::new(400, 'project_invalid', 'Ungültiges Projekt.', @{}) }
    if (-not [IO.Directory]::Exists($full)) { throw [ApiError]::new(404, 'folder_gone', 'Der Ordner existiert nicht mehr.', @{}) }
    # Löschschutz: persönliche Ordner und Ordner, in denen ein Scan-Ordner oder die eigenen Daten liegen
    $protected = (Test-ProtectedPath $full) -or (Test-PathInside $DataDir $full)
    foreach ($r in $model.settings.scanRoots) { if (Test-PathInside $r $full) { $protected = $true } }
    if ($protected) {
        throw [ApiError]::new(403, 'delete_protected', 'Dieser Ordner ist geschützt: Er enthält persönliche Dateien, Systemdateien oder einen anderen Scan-Ordner. Bei Bedarf bitte selbst im Explorer löschen.', @{})
    }
    $name = Split-Path -Leaf $full

    # 1. Passt der Ordner in den Papierkorb? Sonst würde Windows ihn ohne Rückfrage endgültig löschen.
    $size = Get-FolderSize $full
    $limit = Get-RecycleBinLimit $full
    if ($limit -eq 0) {
        throw [ApiError]::new(409, 'recycle_off', 'Der Papierkorb ist für dieses Laufwerk ausgeschaltet. Bitte den Ordner selbst im Explorer löschen.', @{})
    }
    if (($limit -gt 0 -and $size -ge $limit) -or ($limit -lt 0 -and $size -gt 1GB)) {
        $gb = [math]::Round($size / 1GB, 1)
        throw [ApiError]::new(409, 'recycle_too_big', "Der Ordner ist zu groß für den Papierkorb ($gb GB). Bitte selbst im Explorer löschen.", @{ gb = $gb })
    }

    # 2. Wird der Ordner gerade benutzt? Probeweise umbenennen und zurück.
    $probe = "$full.__pruefung"
    try {
        [IO.Directory]::Move($full, $probe)
    } catch {
        throw [ApiError]::new(409, 'folder_in_use', 'Der Ordner oder eine Datei darin ist gerade geöffnet (z. B. in VS Code oder im Explorer). Bitte schließen und erneut versuchen.', @{})
    }
    $restored = $false
    for ($i = 0; $i -lt 10 -and -not $restored; $i++) {
        try { [IO.Directory]::Move($probe, $full); $restored = $true } catch { Start-Sleep -Milliseconds 200 }
    }
    if (-not $restored) {
        Write-Log "WARNUNG: $probe konnte nicht zurückbenannt werden"
        throw [ApiError]::new(500, 'delete_probe_failed', "Interner Fehler: Der Ordner heißt jetzt »$name.__pruefung«. Bitte im Explorer zurückbenennen.", @{ name = "$name.__pruefung" })
    }

    # 3. In den Papierkorb verschieben
    try {
        Add-Type -AssemblyName Microsoft.VisualBasic
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($full,
            [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
            [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)
    } catch {
        Write-Log "Löschen fehlgeschlagen ($full): $($_.Exception.Message)"
        throw [ApiError]::new(500, 'delete_failed', "Der Ordner konnte nicht in den Papierkorb verschoben werden: $($_.Exception.Message)", @{ detail = $_.Exception.Message })
    }
    if (Test-Path -LiteralPath $full) {
        throw [ApiError]::new(500, 'delete_still_there', 'Der Ordner ist noch vorhanden. Bitte im Explorer prüfen.', @{})
    }

    # 4. Dashboard-Daten des Projekts entfernen
    $model = Read-Model
    if ($model.projects.ContainsKey($full)) { [void]$model.projects.Remove($full) }
    $i = Find-InList $model.settings.hiddenPaths $full
    if ($i -ge 0) { $model.settings.hiddenPaths.RemoveAt($i) }
    Save-Model $model
    [void]$script:LmCache.Remove($full)
    Write-Log "Projekt gelöscht (Papierkorb): $full, $([math]::Round($size / 1MB, 1)) MB"
    Send-Json $Response 200 ([ordered]@{ ok = $true; id = $full })
}

# ---------------------------------------------------------------- API: Ausblenden
function Invoke-HideProject($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    $hide = Get-Field $body 'hidden'
    if (-not ($hide -is [bool])) { throw [ApiError]::new(400, 'hidden_not_bool', '„hidden“ muss true oder false sein.', @{}) }
    $i = Find-InList $model.settings.hiddenPaths $entry.path
    if ($hide -and $i -lt 0) { $model.settings.hiddenPaths.Add($entry.path) }
    if (-not $hide -and $i -ge 0) { $model.settings.hiddenPaths.RemoveAt($i) }
    Save-Model $model
    Write-Log ("{0}: {1}" -f $(if ($hide) { 'Ausgeblendet' } else { 'Eingeblendet' }), $entry.path)
    $entry.hidden = [bool]$hide
    Send-Json $Response 200 (Get-ProjectView $model $entry)
}

# ---------------------------------------------------------------- API: manuelle Projekte
function Invoke-AddManual($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $path = Test-NewFolderPath ([string](Get-Field $body 'path'))

    foreach ($e in (Get-ProjectEntries $model $true).entries) {
        if (Test-SamePath $e.path $path) {
            $where = if ($e.source -eq 'scan') { ' (über den Scan-Ordner)' } else { '' }
            $extra = if ($e.hidden) { ' Es ist ausgeblendet; „Ausgeblendete anzeigen“ zeigt es wieder.' } else { '' }
            throw [ApiError]::new(409, 'already_in_dashboard', "Dieser Ordner ist schon im Dashboard$where.$extra", @{ via = $e.source; hidden = [bool]$e.hidden })
        }
    }
    if ($model.settings.manualPaths.Count -ge $MaxManualPaths) { throw [ApiError]::new(400, 'manual_max', "Höchstens $MaxManualPaths manuelle Projekte.", @{ max = $MaxManualPaths }) }

    # Optionale Startwerte: Kategorie und Beschreibung
    $cat = $null
    $rawCat = Get-Field $body 'category'
    if ($rawCat -is [string] -and $rawCat.Trim()) {
        $c = Find-Category $model $rawCat
        if (-not $c) { throw [ApiError]::new(400, 'category_unknown', "Die Kategorie »$rawCat« gibt es nicht.", @{ name = $rawCat }) }
        $cat = [string]$c.name
    }
    $desc = Get-Field $body 'description'
    if ($null -ne $desc) {
        if (-not ($desc -is [string])) { throw [ApiError]::new(400, 'desc_not_text', 'Die Beschreibung muss Text sein.', @{}) }
        $desc = ($desc -replace '[\r\n\t]+', ' ').Trim()
        if ($desc.Length -gt 200) { throw [ApiError]::new(400, 'desc_too_long', 'Die Beschreibung darf höchstens 200 Zeichen lang sein.', @{ max = 200 }) }
    }

    $model.settings.manualPaths.Add($path)
    if ($cat -or $desc) {
        # Vorhandene (verwaiste) Metadaten weiterverwenden, nur die angegebenen Felder setzen
        $meta = Get-StoredMeta $model $path
        if ($cat) { $meta.category = $cat }
        if ($desc) { $meta.description = $desc }
        $meta.updatedAt = (Get-IsoUtc ([datetime]::UtcNow))
        $model.projects[$path] = $meta
    }
    Save-Model $model
    Write-Log "Manuelles Projekt hinzugefügt: $path"
    $entry = Resolve-Project $model $path
    Send-Json $Response 201 (Get-ProjectView $model $entry $true)
}

function Invoke-RemoveManual($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    if ($entry.source -ne 'manual') {
        throw [ApiError]::new(400, 'remove_not_manual', 'Nur manuell hinzugefügte Projekte können aus dem Dashboard entfernt werden. Projekte aus Scan-Ordnern lassen sich ausblenden.', @{})
    }
    $i = Find-InList $model.settings.manualPaths $entry.path
    if ($i -ge 0) { $model.settings.manualPaths.RemoveAt($i) }
    $h = Find-InList $model.settings.hiddenPaths $entry.path
    if ($h -ge 0) { $model.settings.hiddenPaths.RemoveAt($h) }
    # Metadaten bleiben gespeichert (wie bei verschwundenen Ordnern), der Ordner selbst wird nicht angefasst
    Save-Model $model
    Write-Log "Aus Dashboard entfernt (Ordner bleibt): $($entry.path)"
    Send-Json $Response 200 ([ordered]@{ ok = $true; id = $entry.path })
}

function Invoke-RelocateManual($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    if ($entry.source -ne 'manual') { throw [ApiError]::new(400, 'relocate_not_manual', 'Nur bei manuell hinzugefügten Projekten lässt sich der Pfad ändern.', @{}) }
    $newPath = Test-NewFolderPath ([string](Get-Field $body 'path'))
    if (Test-SamePath $newPath $entry.path) { throw [ApiError]::new(400, 'relocate_same', 'Das ist derselbe Pfad.', @{}) }
    foreach ($e in (Get-ProjectEntries $model $true).entries) {
        if (Test-SamePath $e.path $newPath) { throw [ApiError]::new(409, 'relocate_exists', 'Dieser Ordner ist schon im Dashboard.', @{}) }
    }
    $old = $entry.path
    $i = Find-InList $model.settings.manualPaths $old
    $model.settings.manualPaths[$i] = $newPath
    $h = Find-InList $model.settings.hiddenPaths $old
    if ($h -ge 0) { $model.settings.hiddenPaths[$h] = $newPath }
    # Metadaten mitnehmen
    if ($model.projects.ContainsKey($old)) {
        $meta = $model.projects[$old]
        [void]$model.projects.Remove($old)
        $model.projects[$newPath] = $meta
    }
    Save-Model $model
    Write-Log "Pfad geändert: $old -> $newPath"
    $entry = Resolve-Project $model $newPath
    Send-Json $Response 200 (Get-ProjectView $model $entry $true)
}

# ---------------------------------------------------------------- API: Einstellungen
function Invoke-PutScanRoots($Request, $Response) {
    $body = Read-JsonObject $Request
    $raw = Get-Field $body 'scanRoots'
    if (-not (Test-IsList $raw)) { throw [ApiError]::new(400, 'scanroots_not_list', '„scanRoots“ muss eine Liste sein.', @{}) }
    $model = Read-Model
    $new = New-StringList
    foreach ($r in $raw) {
        if (-not ($r -is [string])) { throw [ApiError]::new(400, 'scanroot_not_path', 'Jeder Scan-Ordner muss ein Pfad sein.', @{}) }
        $n = Get-NormPathOrNull ($r.Trim().Trim('"'))
        $existing = if ($n) { Find-InList $model.settings.scanRoots $n } else { -1 }
        if ($existing -ge 0) {
            # Bereits eingerichtet: behalten, auch wenn das Laufwerk gerade fehlt
            $path = $model.settings.scanRoots[$existing]
        } else {
            $path = Test-NewFolderPath $r
        }
        if ((Find-InList $new $path) -ge 0) { throw [ApiError]::new(409, 'scanroot_duplicate', "Der Scan-Ordner »$path« ist bereits enthalten.", @{ path = $path }) }
        $new.Add($path)
    }
    if ($new.Count -gt $MaxScanRoots) { throw [ApiError]::new(400, 'scanroots_max', "Höchstens $MaxScanRoots Scan-Ordner.", @{ max = $MaxScanRoots }) }
    $model.settings.scanRoots = $new
    Save-Model $model
    Write-Log ("Scan-Ordner gesetzt: {0}" -f ($new -join '; '))
    Send-Json $Response 200 ([ordered]@{ settings = (Get-SettingsView $model) })
}

function Invoke-PutCategories($Request, $Response) {
    # Body: { categories: [ { name, color, from? } ] } – vollständige neue Liste.
    #  from = bisheriger Name (Umbenennen). Nicht mehr enthaltene Kategorien werden gelöscht,
    #  betroffene Projekte bekommen dann "Ohne Kategorie".
    $body = Read-JsonObject $Request
    $raw = Get-Field $body 'categories'
    if (-not (Test-IsList $raw)) { throw [ApiError]::new(400, 'categories_not_list', '„categories“ muss eine Liste sein.', @{}) }
    $model = Read-Model

    $newList = New-Object System.Collections.Generic.List[object]
    $names = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    # alter Name -> neuer Name ($null = gelöscht)
    $map = New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($c in $model.settings.categories) { $map[[string]$c.name] = $null }

    foreach ($c in $raw) {
        if (-not ($c -is [System.Collections.IDictionary])) { throw [ApiError]::new(400, 'category_needs_fields', 'Jede Kategorie braucht Name und Farbe.', @{}) }
        $name = Get-Field $c 'name'
        $color = Get-Field $c 'color'
        if (-not ($name -is [string])) { throw [ApiError]::new(400, 'category_name_not_text', 'Der Kategoriename muss Text sein.', @{}) }
        $name = ($name -replace '[\r\n\t]+', ' ').Trim()
        if ($name.Length -lt 1 -or $name.Length -gt 40) { throw [ApiError]::new(400, 'category_name_length', 'Kategorienamen müssen 1 bis 40 Zeichen lang sein.', @{ max = 40 }) }
        if ($ReservedCategories -contains $name) { throw [ApiError]::new(400, 'category_reserved', "Der Name »$name« ist reserviert.", @{ name = $name }) }
        if (-not $names.Add($name)) { throw [ApiError]::new(409, 'category_exists', "Die Kategorie »$name« gibt es schon.", @{ name = $name }) }
        if (-not ($color -is [string]) -or ($Palette -notcontains $color.ToLowerInvariant())) {
            throw [ApiError]::new(400, 'category_color_invalid', 'Bitte eine Farbe aus der Palette wählen.', @{})
        }
        $from = Get-Field $c 'from'
        $oldName = $null
        if ($from -is [string] -and $from) {
            $old = Find-Category $model $from
            if ($old) { $oldName = [string]$old.name }
        } else {
            $old = Find-Category $model $name
            if ($old) { $oldName = [string]$old.name }
        }
        if ($oldName) { $map[$oldName] = $name }
        $newList.Add([ordered]@{ name = $name; color = $color.ToLowerInvariant() })
    }
    if ($newList.Count -gt $MaxCategories) { throw [ApiError]::new(400, 'categories_max', "Höchstens $MaxCategories Kategorien.", @{ max = $MaxCategories }) }

    # Projekte anpassen: umbenannte übernehmen, gelöschte auf null
    $changed = 0
    foreach ($id in @($model.projects.Keys)) {
        $e = $model.projects[$id]
        $cat = [string](Get-Field $e 'category')
        if (-not $cat) { continue }
        $target = $null
        if ($map.ContainsKey($cat)) { $target = $map[$cat] }
        if ($target -cne $cat) {
            $e['category'] = $target
            $changed++
        }
    }
    $model.settings.categories = $newList
    Save-Model $model
    Write-Log "Kategorien gespeichert ($($newList.Count)), $changed Projekte angepasst"
    Send-Json $Response 200 ([ordered]@{ settings = (Get-SettingsView $model); changedProjects = $changed })
}

# ---------------------------------------------------------------- API: Ordnerauswahl
$PickFolderScript = {
    param([string]$Initial, [string]$Title)
    Add-Type -AssemblyName System.Windows.Forms
    # Unsichtbares, immer oben liegendes Besitzerfenster, damit der Dialog vor dem Edge-Fenster erscheint
    $owner = New-Object System.Windows.Forms.Form
    $owner.TopMost = $true
    $owner.ShowInTaskbar = $false
    $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
    $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $owner.Size = New-Object System.Drawing.Size(1, 1)
    $owner.Opacity = 0
    $owner.Show()
    # Windows verweigert Hintergrundprozessen den Fokus; ein kurzer Alt-Tastendruck hebt die Sperre auf
    if (-not ('DashboardFocus' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DashboardFocus {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    public static void Force(IntPtr h) {
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(h);
    }
}
'@
    }
    [DashboardFocus]::Force($owner.Handle)
    $owner.Activate()
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = $Title
    $dlg.ShowNewFolderButton = $true
    if ($Initial -and [IO.Directory]::Exists($Initial)) { $dlg.SelectedPath = $Initial }
    try {
        if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { return $dlg.SelectedPath }
        return $null
    } finally {
        $dlg.Dispose()
        $owner.Close()
        $owner.Dispose()
    }
}

function Invoke-PickFolder($Request, $Response) {
    $body = Read-JsonBody $Request
    $initial = Get-NormPathOrNull ([string](Get-Field $body 'initial')).Trim().Trim('"')
    if ($initial -and -not [IO.Directory]::Exists($initial)) { $initial = $null }
    if (-not $initial) {
        $model = Read-Model
        if ($model.settings.scanRoots.Count -gt 0) { $initial = $model.settings.scanRoots[0] } else { $initial = $DefaultScanRoot }
    }
    $title = 'Projektordner auswählen'
    $path = $null
    try {
        if ([Threading.Thread]::CurrentThread.GetApartmentState() -eq [Threading.ApartmentState]::STA) {
            $path = & $PickFolderScript $initial $title
        } else {
            # Dialoge brauchen einen STA-Thread
            $rs = [runspacefactory]::CreateRunspace()
            $rs.ApartmentState = [Threading.ApartmentState]::STA
            $rs.ThreadOptions = [Management.Automation.Runspaces.PSThreadOptions]::ReuseThread
            $rs.Open()
            $ps = [powershell]::Create()
            try {
                $ps.Runspace = $rs
                [void]$ps.AddScript($PickFolderScript.ToString()).AddArgument($initial).AddArgument($title)
                $out = $ps.Invoke()
                if ($out.Count -gt 0) { $path = [string]$out[$out.Count - 1] }
            } finally { $ps.Dispose(); $rs.Dispose() }
        }
    } finally {
        # Während der Dialog offen war, konnten keine Heartbeats verarbeitet werden
        $script:LastHeartbeat = [datetime]::UtcNow
    }
    if ($path) { $path = Get-NormPathOrNull ([string]$path) }
    Send-Json $Response 200 ([ordered]@{ path = $path })
}

# ---------------------------------------------------------------- API: Export / Import
function Invoke-Export($Request, $Response) {
    Send-Json $Response 200 ([ordered]@{
        app        = 'projectdeck'
        exportedAt = (Get-IsoUtc ([datetime]::UtcNow))
        data       = (Get-ModelDoc (Read-Model))
    })
}

# Body: eine Export-Datei ({ app, data }) oder der Inhalt einer dashboard.json ({ version, settings, projects }).
# Ersetzt alle Daten; die bisherige Datei bleibt als dashboard.json.vor-import-<Zeit> liegen.
function Invoke-Import($Request, $Response) {
    $body = Read-JsonObject $Request $MaxImportBytes
    $data = $body
    if ((Test-Key $body 'app')) {
        # 'projekt-dashboard': Sicherungen aus der Zeit vor der Umbenennung
        if (@('projectdeck', 'projekt-dashboard') -notcontains [string]$body['app']) { throw [ApiError]::new(400, 'import_wrong_app', 'Die Datei stammt nicht aus ProjectDeck.', @{}) }
        $data = Get-Field $body 'data'
    }
    if (-not ($data -is [System.Collections.IDictionary]) -or -not ((Test-Key $data 'settings') -or (Test-Key $data 'projects'))) {
        throw [ApiError]::new(400, 'import_invalid', 'Die Datei enthält keine Dashboard-Daten.', @{})
    }
    $ver = Get-Field $data 'version'
    if ($null -ne $ver -and -not ($ver -is [int] -or $ver -is [long] -or $ver -is [decimal] -or $ver -is [double])) {
        throw [ApiError]::new(400, 'import_invalid', 'Die Datei enthält keine Dashboard-Daten.', @{})
    }
    if ($null -ne $ver -and [double]$ver -gt $DataVersion) {
        throw [ApiError]::new(400, 'import_too_new', 'Die Datei stammt aus einer neueren Version des Dashboards.', @{ version = [int]$ver })
    }
    # Sicherung von macOS/Linux: Alle Pfade fielen beim Einlesen weg, die eigenen Daten wären ersetzt
    $paths = New-Object System.Collections.Generic.List[string]
    $dp = Get-Field $data 'projects'
    if ($dp -is [System.Collections.IDictionary]) { foreach ($k in $dp.Keys) { $paths.Add([string]$k) } }
    foreach ($key in @('scanRoots', 'manualPaths', 'hiddenPaths')) {
        $l = Get-Field (Get-Field $data 'settings') $key
        if (Test-IsList $l) { foreach ($x in $l) { if ($x -is [string]) { $paths.Add($x) } } }
    }
    if (@($paths | Where-Object { $_ -match '^/(?!/)' }).Count -and -not @($paths | Where-Object { Get-NormPathOrNull $_ }).Count) {
        throw [ApiError]::new(400, 'import_other_system', 'Die Sicherung stammt von einem anderen Betriebssystem. Ihre Ordnerpfade gibt es hier nicht, deshalb wurde nichts geändert.', @{})
    }
    try { $model = ConvertTo-Model $data }
    catch { throw [ApiError]::new(400, 'import_invalid', 'Die Datei enthält keine Dashboard-Daten.', @{}) }
    # Über den Grenzen von PUT /api/project ließe sich das Projekt danach nicht mehr speichern
    foreach ($id in @($model.projects.Keys)) {
        $m = Get-StoredMeta $model $id
        if ($m.notes.Length -gt 20000 -or $m.description.Length -gt 200 -or
            @($m.links).Count -gt 30 -or @($m.links | Where-Object { ([string]$_.title).Length -gt 200 }).Count -or
            @($m.todos).Count -gt 200 -or @($m.todos | Where-Object { ([string]$_.text).Length -gt 300 }).Count) {
            throw [ApiError]::new(400, 'import_limits', "Die Angaben zu »$id« sind zu umfangreich. Es wurde nichts geändert.", @{ path = $id })
        }
    }
    # Nur bekannte Felder übernehmen; ungültige Werte ersetzt das Lesen später durch Standardwerte
    $known = @('category', 'description', 'status', 'priority', 'deadline', 'notes', 'links', 'todos', 'pinned', 'start', 'updatedAt')
    foreach ($id in @($model.projects.Keys)) {
        $clean = [ordered]@{}
        foreach ($k in $known) { if ((Test-Key $model.projects[$id] $k)) { $clean[$k] = $model.projects[$id][$k] } }
        $model.projects[$id] = $clean
    }

    $backup = $null
    if (Test-Path -LiteralPath $DataFile) {
        $backup = "$DataFile.vor-import-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')"
        [IO.File]::Copy($DataFile, $backup, $true)
        # Nur die letzten 5 Sicherungen behalten (Namen sind nach Zeit sortierbar)
        $old = @([IO.Directory]::GetFiles($DataDir, 'dashboard.json.vor-import-*') | Sort-Object -Descending | Select-Object -Skip 5)
        foreach ($f in $old) { try { [IO.File]::Delete($f) } catch { } }
    }
    Save-Model $model
    $script:LmCache.Clear()
    Write-Log "Daten importiert: $($model.projects.Count) Projekteinträge$(if ($backup) { ", vorher gesichert als $backup" })"
    Send-Json $Response 200 ([ordered]@{
        ok       = $true
        projects = $model.projects.Count
        backup   = $(if ($backup) { Split-Path -Leaf $backup } else { $null })
    })
}

# ---------------------------------------------------------------- API: Startkandidaten
function Invoke-StartCandidates($Request, $Response) {
    $model = Read-Model
    $entry = Resolve-Project $model (Get-QueryParam $Request 'id')
    $list = New-Object System.Collections.Generic.List[string]
    if (-not $entry.missing) {
        $patterns = @('*.bat', '*.cmd', '*.ps1', '*.lnk', '*.exe')
        foreach ($sub in @('', 'scripts', 'bin')) {
            $dir = if ($sub) { Join-Path $entry.path $sub } else { $entry.path }
            if (-not [IO.Directory]::Exists($dir)) { continue }
            $files = New-Object System.Collections.Generic.List[string]
            try {
                foreach ($f in ([IO.DirectoryInfo]$dir).EnumerateFiles()) {
                    $match = $false
                    foreach ($p in $patterns) { if ($f.Name -like $p) { $match = $true; break } }
                    if (-not $match -and $f.Name -ieq 'index.html') { $match = $true }
                    if ($match) { $files.Add($(if ($sub) { "$sub\$($f.Name)" } else { $f.Name })) }
                }
            } catch { }
            $files.Sort([StringComparer]::CurrentCultureIgnoreCase)
            foreach ($f in $files) { if ($list.Count -lt 20) { $list.Add($f) } }
        }
    }
    Send-Json $Response 200 ([ordered]@{ candidates = [string[]]$list.ToArray() })
}

# ---------------------------------------------------------------- API: Öffnen / Starten
function Invoke-Open($Request, $Response) {
    $body = Read-JsonObject $Request
    $model = Read-Model
    $entry = Resolve-Project $model (Get-Field $body 'id')
    $path = $entry.path
    $target = [string](Get-Field $body 'target')
    if ($entry.missing -and $target -ne 'link') { throw [ApiError]::new(404, 'open_folder_missing', "Der Ordner wurde nicht gefunden: $path", @{ path = $path }) }

    switch ($target) {
        'folder' {
            Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"{0}"' -f $path)
        }
        'vscode' {
            $code = Find-VSCode
            if (-not $code) { throw [ApiError]::new(404, 'vscode_not_found', 'VS Code wurde nicht gefunden. Bitte VS Code installieren.', @{}) }
            if ($code -like '*.cmd') {
                Start-Process -FilePath $code -ArgumentList ('"{0}"' -f $path) -WindowStyle Hidden
            } else {
                Start-Process -FilePath $code -ArgumentList ('"{0}"' -f $path)
            }
        }
        'link' {
            # Nur Links öffnen, die im Projekt gespeichert sind – nie beliebige URLs
            $url = [string](Get-Field $body 'url')
            $meta = Get-StoredMeta $model $path
            $known = $false
            foreach ($l in $meta.links) { if ($l.url -ceq $url) { $known = $true; break } }
            if (-not $known) { throw [ApiError]::new(400, 'link_unknown', 'Dieser Link ist im Projekt nicht gespeichert.', @{}) }
            if ($url -match '^(?i)file:') {
                $local = ([Uri]$url).LocalPath
                if (-not (Test-Path -LiteralPath $local)) { throw [ApiError]::new(404, 'link_path_missing', "Pfad nicht gefunden: $local", @{ path = $local }) }
                Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"{0}"' -f $local)
            } else {
                Start-Process -FilePath $url
            }
        }
        'start' {
            # Nur das gespeicherte Startziel ausführen – nie einen vom Client gelieferten Pfad
            $start = (Get-StoredMeta $model $path).start
            if (-not $start) { throw [ApiError]::new(400, 'start_none', 'Für dieses Projekt ist kein Startziel eingestellt.', @{}) }
            if ($start.type -eq 'url') {
                if (-not (Test-WebUrl $start.value)) { throw [ApiError]::new(400, 'start_url_stored_invalid', 'Die gespeicherte Webadresse ist ungültig.', @{}) }
                Start-Process -FilePath $start.value
            } else {
                $file = Resolve-StartFile $path $start.value
                if (-not $file) { throw [ApiError]::new(400, 'start_file_outside', 'Die Startdatei liegt nicht im Projektordner.', @{}) }
                if (-not [IO.File]::Exists($file)) { throw [ApiError]::new(404, 'start_file_gone', "Die Startdatei »$($start.value)« gibt es nicht mehr.", @{ file = $start.value }) }
                $fileDir = Split-Path -Parent $file
                $ext = [IO.Path]::GetExtension($file).ToLowerInvariant()
                if ($ext -eq '.ps1') {
                    # Sonst öffnet Windows .ps1-Dateien nur im Editor
                    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
                    Start-Process -FilePath $ps -WorkingDirectory $path -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $file)
                } elseif ($ext -eq '.bat' -or $ext -eq '.cmd') {
                    # Doppelte Anführungszeichen: cmd /c entfernt das äußere Paar
                    $cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
                    Start-Process -FilePath $cmd -WorkingDirectory $fileDir -ArgumentList ('/c ""{0}""' -f $file) -WindowStyle Normal
                } else {
                    Start-Process -FilePath $file -WorkingDirectory $fileDir
                }
            }
        }
        default { throw [ApiError]::new(400, 'open_target_unknown', 'Unbekanntes Ziel. Erlaubt: folder, vscode, link, start.', @{}) }
    }
    Write-Log "Geöffnet ($target): $path"
    Send-Json $Response 200 ([ordered]@{ ok = $true })
}

# ---------------------------------------------------------------- Statische Dateien
function Invoke-Static($Request, $Response, [string]$RelPath) {
    if ($RelPath -eq '/favicon.ico') {
        if (Test-Path -LiteralPath $IconFile) {
            Send-Bytes $Response 200 'image/x-icon' ([IO.File]::ReadAllBytes($IconFile)); return
        }
        Send-Bytes $Response 404 'text/plain; charset=utf-8' ($Utf8.GetBytes('Nicht gefunden')); return
    }
    if ($RelPath -eq '/' -or $RelPath -eq '') { $RelPath = '/index.html' }
    $rel = $RelPath.TrimStart('/').Replace('/', '\')
    if ($rel -match '(^|\\)\.\.(\\|$)' -or $rel.Contains(':') -or $rel.StartsWith('\')) {
        Send-Bytes $Response 403 'text/plain; charset=utf-8' ($Utf8.GetBytes('Verboten')); return
    }
    $webRoot = [IO.Path]::GetFullPath($WebDir).TrimEnd('\') + '\'
    $full = [IO.Path]::GetFullPath((Join-Path $webRoot $rel))
    if (-not $full.StartsWith($webRoot, $IC)) {
        Send-Bytes $Response 403 'text/plain; charset=utf-8' ($Utf8.GetBytes('Verboten')); return
    }
    $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
    if (-not $ContentTypes.ContainsKey($ext) -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
        Send-Bytes $Response 404 'text/plain; charset=utf-8' ($Utf8.GetBytes('Nicht gefunden')); return
    }
    Send-Bytes $Response 200 $ContentTypes[$ext] ([IO.File]::ReadAllBytes($full))
}

# ---------------------------------------------------------------- Routing
$script:LastHeartbeat = $null

function Invoke-Request($Context) {
    $req = $Context.Request
    $res = $Context.Response
    try {
        $raw = $req.RawUrl
        $q = $raw.IndexOf('?'); if ($q -ge 0) { $raw = $raw.Substring(0, $q) }
        $path = [Uri]::UnescapeDataString($raw)
        $method = $req.HttpMethod.ToUpperInvariant()

        if ($path.StartsWith('/api/')) {
            # Schutz vor Anfragen fremder Webseiten (CSRF): nur eigene Herkunft, nur JSON
            $origin = $req.Headers['Origin']
            if ($origin -and $origin -ne "http://localhost:$Port" -and $origin -ne "http://127.0.0.1:$Port") {
                throw [ApiError]::new(403, 'forbidden_origin', 'Fremde Herkunft nicht erlaubt.', @{})
            }
            if ($method -eq 'POST' -or $method -eq 'PUT') {
                if (-not $req.ContentType -or -not $req.ContentType.StartsWith('application/json', $IC)) {
                    throw [ApiError]::new(415, 'content_type', 'Content-Type muss application/json sein.', @{})
                }
            }

            $route = "$method $path"
            switch -CaseSensitive ($route) {
                'GET /api/ping'                 { Send-Json $res 200 ([ordered]@{ app = 'projectdeck' }); break }
                'POST /api/heartbeat'           { $script:LastHeartbeat = [datetime]::UtcNow; Send-Json $res 200 ([ordered]@{ ok = $true }); break }
                'GET /api/projects'             { Invoke-GetProjects $req $res; break }
                'POST /api/projects'            { Invoke-CreateProject $req $res; break }
                'PUT /api/project'              { Invoke-PutProject $req $res; break }
                'POST /api/project/delete'      { Invoke-DeleteProject $req $res; break }
                'POST /api/project/hide'        { Invoke-HideProject $req $res; break }
                'POST /api/manual'              { Invoke-AddManual $req $res; break }
                'POST /api/manual/remove'       { Invoke-RemoveManual $req $res; break }
                'POST /api/manual/relocate'     { Invoke-RelocateManual $req $res; break }
                'PUT /api/settings/scanroots'   { Invoke-PutScanRoots $req $res; break }
                'PUT /api/settings/categories'  { Invoke-PutCategories $req $res; break }
                'POST /api/pick-folder'         { Invoke-PickFolder $req $res; break }
                'GET /api/start-candidates'     { Invoke-StartCandidates $req $res; break }
                'GET /api/export'               { Invoke-Export $req $res; break }
                'POST /api/import'              { Invoke-Import $req $res; break }
                'POST /api/open'                { Invoke-Open $req $res; break }
                default                         { throw [ApiError]::new(404, 'unknown_api', 'Unbekannter API-Pfad.', @{}) }
            }
        } elseif ($method -eq 'GET') {
            Invoke-Static $req $res $path
        } else {
            throw [ApiError]::new(405, 'method_not_allowed', 'Methode nicht erlaubt.', @{})
        }
    } catch [ApiError] {
        $e = $_.Exception
        try { Send-Error $res $e.Status $e.Message $e.Code $e.Params } catch { }
    } catch {
        Write-Log "Fehler bei $($req.HttpMethod) $($req.RawUrl): $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)"
        try { Send-Error $res 500 "Interner Fehler. Details in $LogFile." 'internal' } catch { }
    } finally {
        try { $res.Close() } catch { }
    }
}

# ---------------------------------------------------------------- Hauptschleife
# $listener ist dieselbe Variable wie der Parameter $Listener (PowerShell unterscheidet keine Groß-/Kleinschreibung)
if ($null -eq $listener) {
    $listener = New-Object System.Net.HttpListener
    $listener.Prefixes.Add("http://localhost:$Port/")
    try {
        $listener.Start()
    } catch {
        Write-Log "Server konnte Port $Port nicht öffnen: $($_.Exception.Message)"
        exit 1
    }
}
Write-Log "Server gestartet auf http://localhost:$Port/ (PID $PID)"

# Vorwärmen, solange Edge noch hochfährt: Beim ersten Aufruf übersetzt PowerShell die Funktionen erst,
# das kostet sonst bei der ersten Projektliste spürbar Zeit. Ergebnis wird verworfen.
try {
    $warmModel = Read-Model
    $warmList = New-Object System.Collections.Generic.List[object]
    foreach ($e in (Get-ProjectEntries $warmModel $true).entries) { $warmList.Add((Get-ProjectView $warmModel $e $false $true)) }
    [void](ConvertTo-JsonText ([ordered]@{ projects = $warmList.ToArray(); settings = (Get-SettingsView $warmModel) }))
    Remove-Variable warmModel, warmList -ErrorAction SilentlyContinue
} catch { }

$startTime = [datetime]::UtcNow
$lastTick = $startTime
$pending = $null
$reason = ''

try {
    while ($true) {
        try {
            if ($null -eq $pending) { $pending = $listener.GetContextAsync() }
            if ($pending.Wait(500)) {
                $ctx = $pending.Result
                $pending = $null
                Invoke-Request $ctx
            }
        } catch {
            $pending = $null
            Write-Log "Fehler in der Hauptschleife: $($_.Exception.Message)"
            if (-not $listener.IsListening) { $reason = 'Listener gestoppt'; break }
            Start-Sleep -Milliseconds 200
        }

        $now = [datetime]::UtcNow
        # Großer Zeitsprung = PC war im Standby (oder ein Dialog war offen). Dann Frist neu beginnen.
        if (($now - $lastTick).TotalSeconds -gt 15) {
            if ($null -ne $script:LastHeartbeat) { $script:LastHeartbeat = $now } else { $startTime = $now }
            Write-Log 'Zeitsprung erkannt, Heartbeat-Frist neu gestartet'
        }
        $lastTick = $now

        if ($null -eq $script:LastHeartbeat) {
            if (($now - $startTime).TotalSeconds -gt $StartupGraceSec) { $reason = "kein Heartbeat innerhalb von $StartupGraceSec s nach dem Start"; break }
        } elseif (($now - $script:LastHeartbeat).TotalSeconds -gt $HeartbeatTimeoutSec) {
            $reason = "kein Heartbeat seit $HeartbeatTimeoutSec s (Fenster geschlossen)"; break
        }
    }
} finally {
    try { $listener.Stop(); $listener.Close() } catch { }
    Write-Log "Server beendet: $reason"
}
