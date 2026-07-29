@echo off
setlocal
cd /d "%~dp0.."
set "PORTAL_RUNTIME_MODE=production"
call npm.cmd run dev
