// Click pada window scrcpy berbasis koordinat device.
// Pemakaian: node scrcpy-click.js <devX> <devY> [devW] [devH]
const { execFileSync } = require('child_process');

const devX = Number(process.argv[2]);
const devY = Number(process.argv[3]);
const devW = Number(process.argv[4] || 1080);
const devH = Number(process.argv[5] || 2340);

const ps = `
$ErrorActionPreference='Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ScrWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
}
"@
$p = Get-Process scrcpy | Select-Object -First 1
$h = $p.MainWindowHandle
[ScrWin]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 400
$cr = New-Object ScrWin+RECT
[ScrWin]::GetClientRect($h, [ref]$cr) | Out-Null
$cw = $cr.R - $cr.L; $ch = $cr.B - $cr.T
$pt = New-Object ScrWin+POINT
[ScrWin]::ClientToScreen($h, [ref]$pt) | Out-Null
$ox = $pt.X; $oy = $pt.Y
$sx = [int]($pt.X + (${devX} * $cw / ${devW}))
$sy = [int]($pt.Y + (${devY} * $ch / ${devH}))
[ScrWin]::SetCursorPos($sx, $sy) | Out-Null
Start-Sleep -Milliseconds 150
[ScrWin]::mouse_event(0x0002,0,0,0,0)
Start-Sleep -Milliseconds 100
[ScrWin]::mouse_event(0x0004,0,0,0,0)
Write-Output "client=\$cw x \$ch origin=\$ox,\$oy click=\$sx,\$sy"
`;
try {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 60000 });
  console.log(out.trim());
} catch (e) {
  console.error('ERR', (e.stderr || e.message || '').toString().trim().slice(0, 300));
  process.exit(1);
}
