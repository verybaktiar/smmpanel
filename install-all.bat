@echo off
setlocal
chcp 65001 >nul
title SMM Panel - Install Semua Kebutuhan
cd /d "%~dp0"

echo ============================================
echo   SMM PANEL - INSTALL SEMUA KEBUTUHAN
echo ============================================
echo Skrip ini mengecek dulu, lalu memasang hanya yang belum ada.
echo.

REM ---------- 1. Node.js ----------
where node >nul 2>nul
if errorlevel 1 (
  echo [1/7] Node.js BELUM terpasang.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo   winget tidak tersedia. Pasang Node.js LTS manual:
    echo   https://nodejs.org/en/download
    echo   Setelah terpasang, jalankan install-all.bat lagi.
    pause
    exit /b 1
  )
  echo   Menginstal Node.js LTS via winget ^(butuh internet, mungkin minta izin admin^)...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  where node >nul 2>nul
  if errorlevel 1 (
    echo   Instalasi belum aktif di jendela ini.
    echo   Tutup jendela ini, buka lagi, lalu jalankan install-all.bat.
    pause
    exit /b 1
  )
) else (
  echo [1/7] Node.js sudah terpasang:
  node --version
)

REM ---------- 2. npm ----------
where npm >nul 2>nul
if errorlevel 1 (
  echo [2/7] npm tidak ditemukan. Pasang ulang Node.js LTS lalu coba lagi.
  pause
  exit /b 1
)
echo [2/7] npm sudah terpasang:
call npm --version
if errorlevel 1 goto :gagal

REM ---------- 3. Dependensi backend ----------
echo [3/7] Memasang dependensi backend ^(npm install^)...
call npm install --no-audit --no-fund
if errorlevel 1 goto :gagal

REM ---------- 4. Dependensi frontend ----------
echo [4/7] Memasang dependensi frontend...
pushd frontend
call npm install --no-audit --no-fund
if errorlevel 1 (
  popd
  goto :gagal
)
echo   Membangun dashboard produksi ^(frontend/dist^)...
call npm run build
if errorlevel 1 (
  popd
  goto :gagal
)
popd

REM ---------- 5. Browser otomasi ----------
echo [5/7] Memastikan browser Playwright + Patchright...
echo   ^(unduhan besar bila belum ada; aman diulang, yang sudah ada dilewati^)
call npx playwright install chromium
call npx patchright install chromium

REM ---------- 6. .env ----------
if exist .env (
  echo [6/7] .env sudah ada - tidak diubah.
) else (
  echo [6/7] Membuat .env baru dari .env.example dengan kunci acak...
  copy /y .env.example .env >nul
  node -e "const fs=require('fs'),c=require('crypto');let t=fs.readFileSync('.env','utf8');const h=n=>c.randomBytes(n).toString('hex');t=t.replace(/^API_KEY=.*$/m,'API_KEY='+h(32)).replace(/^ENCRYPTION_KEY=.*$/m,'ENCRYPTION_KEY='+h(32)).replace(/^MAIL_WEBHOOK_SECRET=.*$/m,'MAIL_WEBHOOK_SECRET='+h(32));fs.writeFileSync('.env',t);console.log('   .env dibuat (API_KEY, ENCRYPTION_KEY, MAIL_WEBHOOK_SECRET acak)')"
  if errorlevel 1 goto :gagal
)

REM ---------- 7. Folder runtime + verifikasi ----------
echo [7/7] Menyiapkan folder runtime dan verifikasi...
for %%D in (sessions uploads logs backups farm-shots .tmp-logs) do if not exist "%%D" mkdir "%%D"
echo.
echo Menjalankan tes verifikasi ^(npm test^)...
call npm test
if errorlevel 1 (
  echo.
  echo PERINGATAN: tes verifikasi gagal. Periksa pesan di atas sebelum memakai panel.
  pause
  exit /b 1
)

echo.
echo ============================================
echo   INSTALASI SELESAI
echo ============================================
echo - Jalankan start-all.bat untuk menyalakan server + dashboard.
echo - Catatan: database.db dan .env TIDAK ikut repo. Data akun lama
echo   dipulihkan terpisah lewat backup terenkripsi bila diperlukan.
echo - PostgreSQL opsional: isi PG* di .env bila ingin heartbeat worker.
echo.
pause
exit /b 0

:gagal
echo.
echo ============================================
echo   INSTALASI GAGAL - lihat pesan di atas.
echo   Perbaiki penyebabnya lalu jalankan ulang skrip ini.
echo ============================================
pause
exit /b 1
