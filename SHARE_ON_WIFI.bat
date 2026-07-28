@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto no_node
node.exe "%~dp0server.mjs" share
goto end
:no_node
echo Node.js is required to share this site on Wi-Fi.
pause
:end
endlocal
