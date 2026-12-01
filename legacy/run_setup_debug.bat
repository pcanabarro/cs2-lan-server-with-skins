@echo off
setlocal EnableExtensions

echo Running setup in debug mode...
echo Script path: %~dp0..\setup_cs2_lan.bat
echo.

call "%~dp0..\setup_cs2_lan.bat"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
echo setup_cs2_lan.bat exited with code: %EXIT_CODE%
echo.
echo If there was an error, copy the last 30 lines from this window.
pause
exit /b %EXIT_CODE%
