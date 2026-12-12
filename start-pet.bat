@echo off
setlocal
set "REPO_DIR=%~dp0"
if "%REPO_DIR:~-1%"=="\" set "REPO_DIR=%REPO_DIR:~0,-1%"
cd /d "%REPO_DIR%"
powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File "%REPO_DIR%\start-pet.ps1"
