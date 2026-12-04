// Klik jendela scrcpy lewat Windows: SetCursorPos + mouse_event.
// scrcpy dengan --mouse=uhid mengirim tap sebagai mouse HID fisik, yang tidak
// difilter TikTok seperti `input tap`.
// Pemakaian: node win-click.js <winX> <winY> [klik]
const { execFileSync } = require('child_process');

const x = Number(process.argv[2]);
const y = Number(process.argv[3]);
if (!Number.isFinite(x) || !Number.isFinite(y)) {
  console.error('usage: node win-click.js <x> <y>');
  process.exit(1);
}

const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
}
"@
[M]::SetCursorPos(${x}, ${y}) | Out-Null
Start-Sleep -Milliseconds 120
[M]::mouse_event(0x0002,0,0,0,0)
Start-Sleep -Milliseconds 90
[M]::mouse_event(0x0004,0,0,0,0)
Write-Output "clicked ${x},${y}"
`;

const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
console.log(out.trim());
