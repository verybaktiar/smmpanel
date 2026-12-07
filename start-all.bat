@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title SMM Panel - Start All
cd /d "%~dp0"

echo ============================================
echo   SMM PANEL - MENYALAKAN SEMUA SERVER
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang. Jalankan install-all.bat dulu.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Dependensi belum terpasang. Jalankan install-all.bat dulu.
  pause
  exit /b 1
)
if not exist .env (
  echo .env belum ada. Jalankan install-all.bat dulu.
  pause
  exit /b 1
)

REM ---------- Server API :3000 ----------
set PORT3000=
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3000 " ^| findstr "LISTENING"') do set PORT3000=%%P
if defined PORT3000 (
  echo [server] port 3000 sudah dipakai ^(PID !PORT3000!^) - dilewati.
) else (
  start "SMM Server" /D "%~dp0" cmd /k "node server.js"
  echo [server] dinyalakan di port 3000.
)

REM ---------- Worker antrean ----------
start "SMM Worker" /D "%~dp0" cmd /k "node worker.js"
echo [worker] dinyalakan.

REM ---------- Scheduler ----------
start "SMM Scheduler" /D "%~dp0" cmd /k "node index.js"
echo [scheduler] dinyalakan.

REM ---------- Dashboard Vite :5175 ----------
set PORT5175=
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":5175 " ^| findstr "LISTENING"') do set PORT5175=%%P
if defined PORT5175 (
  echo [dashboard] port 5175 sudah dipakai ^(PID !PORT5175!^) - dilewati.
) else (
  start "SMM Dashboard" /D "%~dp0frontend" cmd /k "npm run dev"
  echo [dashboard] dinyalakan di port 5175.
)

echo.
echo Menunggu server siap ^(8 detik^)...
ping -n 9 127.0.0.1 >nul
echo Membuka dashboard di browser: http://localhost:5175/
start "" http://localhost:5175/

echo.
echo Semua proses berjalan di jendela masing-masing.
echo Menutup jendela ini TIDAK mematikan server.
echo Gunakan stop-all.bat untuk mematikan semuanya.
pause
exit /b 0
