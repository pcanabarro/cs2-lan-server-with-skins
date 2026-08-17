@echo off
setlocal EnableExtensions

echo setup_cs2_lan.bat now points to the stable skins-only setup.
echo It will run repair_skins_plugin.bat.
echo.
call "%~dp0repair_skins_plugin.bat" %*
exit /b %ERRORLEVEL%
