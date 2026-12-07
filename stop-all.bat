@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title SMM Panel - Stop All
cd /d "%~dp0"

echo ============================================
echo   SMM PANEL - MEMATIKAN SEMUA SERVER
echo ============================================
echo.

REM ---------- 1. Jendela yang dibuka start-all.bat ----------
taskkill /FI "WINDOWTITLE eq SMM Server*" /T /F >nul 2>nul
taskkill /FI "WINDOWTITLE eq SMM Worker*" /T /F >nul 2>nul
taskkill /FI "WINDOWTITLE eq SMM Scheduler*" /T /F >nul 2>nul
taskkill /FI "WINDOWTITLE eq SMM Dashboard*" /T /F >nul 2>nul
echo [1/2] Jendela panel yang dilacak judulnya: dihentikan ^(bila ada^).

REM ---------- 2. Fallback: proses pemegang port panel ----------
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3000 " ^| findstr "LISTENING"') do (
  echo       Menghentikan proses port 3000 ^(PID %%P^)...
  taskkill /PID %%P /T /F >nul 2>nul
)
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":5175 " ^| findstr "LISTENING"') do (
  echo       Menghentikan proses port 5175 ^(PID %%P^)...
  taskkill /PID %%P /T /F >nul 2>nul
)
echo [2/2] Proses pemegang port 3000/5175: dihentikan ^(bila ada^).

echo.
echo Selesai. Semua proses panel sudah dimatikan.
pause
exit /b 0
