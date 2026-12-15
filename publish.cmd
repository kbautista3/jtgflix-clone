@echo off
chcp 65001 >nul
cd /d %~dp0

echo ============================================================
echo  One-click publish  (gate check + publish)
echo ============================================================
echo.

echo [1/2] Checking publish gate...
node tools\gate-status.js
if errorlevel 1 goto CANCELLED

echo.
echo [2/2] Gate passed. Publishing...
call npm run publish:servers
if errorlevel 1 goto FAILED

echo.
echo Published OK. Syncing back local...
call npm run sync:github
echo.
echo DONE.
pause
exit /b 0

:CANCELLED
echo.
echo Gate NOT passed. Publish cancelled. Remote servers.json unchanged.
pause
exit /b 2

:FAILED
echo.
echo Publish FAILED. Remote servers.json unchanged.
pause
exit /b 1
