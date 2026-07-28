@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto no_node
node.exe "%~dp0server.mjs" local
goto end
:no_node
echo Node.js is required. You can open index.html directly instead.
pause
:end
endlocal
