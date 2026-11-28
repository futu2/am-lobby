@echo off
rem AM游戏大厅 launcher for Windows.
rem Runs the app and opens the browser; closes when the server stops.
setlocal

cd /d "%~dp0"

if not exist "am-lobby.exe" (
    echo am-lobby.exe not found. Extract the whole zip, not just this script.
    pause
    exit /b 1
)

rem Optional: set a fixed port. Without it a free port is chosen each run.
rem set LOBBY_CLIENT_PORT=18734

"am-lobby.exe" %*
set EXITCODE=%ERRORLEVEL%

if not "%EXITCODE%"=="0" (
    echo.
    echo am-lobby exited with code %EXITCODE%.
    pause
)

exit /b %EXITCODE%
