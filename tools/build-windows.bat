@echo off
setlocal
where py >nul 2>nul
if errorlevel 1 (
    python "%~dp0build_desktop.py" windows %*
) else (
    py -3 "%~dp0build_desktop.py" windows %*
)
exit /b %errorlevel%
