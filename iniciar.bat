@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Falta o Node.js 20 ou superior: https://nodejs.org & pause & exit /b 1)
rem Abre o browser so depois de o servidor arrancar.
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3100"
node --use-system-ca server.mjs
pause
