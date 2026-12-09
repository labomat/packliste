@echo off
rem Baut die App nach dist\ ? funktioniert unabhaengig von PATH und PowerShell-Skriptsperre
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
call npm.cmd run build
