@echo off
rem Installs the WhatIDo self-signed certificate into Trusted Root on Windows.
rem Run as administrator (right-click - Run as administrator).
rem Pass arguments through to the PowerShell script, e.g.:
rem   install-cert.cmd -StoreLocation CurrentUser
rem   install-cert.cmd -Uninstall
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-whatido-cert.ps1" %*
echo.
pause
