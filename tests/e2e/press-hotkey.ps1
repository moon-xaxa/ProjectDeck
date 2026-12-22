# Drückt Strg+Alt+P wie auf der Tastatur (Windows). Für tests/e2e/e2e.mjs.
Add-Type -Namespace PD -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
$keys = 0x11, 0x12, 0x50     # Strg, Alt, P
foreach ($k in $keys) { [PD.Keys]::keybd_event($k, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }
[array]::Reverse($keys)
foreach ($k in $keys) { [PD.Keys]::keybd_event($k, 0, 2, [UIntPtr]::Zero) }
