@echo off
title IEUM room installer
echo IEUM - please wait...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "irm 'https://namer-kimhyojin.github.io/ieum-ai-room/install.txt' | iex"
if errorlevel 1 echo Failed. Check the internet connection and run this file again.
echo.
pause
