@echo off
cd /d "%~dp0"
start "" "%~dp0widget\node_modules\electron\dist\electron.exe" "%~dp0widget" %*
