@echo off
setlocal
chcp 65001 >nul 2>&1
title Somnia Setup
where node >nul 2>&1
if errorlevel 1 goto node_missing
node -e "if (Number(process.versions.node.split('.')[0]) < 22) process.exit(1)"
if errorlevel 1 goto node_missing
if not "%~1"=="" goto arguments

echo Select one host. / 请选择一个客户端。
echo 1. DeepSeek Harness   2. Claude   3. Codex
echo 4. Gemini / Antigravity   5. Cursor   6. Windsurf   X. Exit / 退出
set "SOMNIA_SELECTED_HOST="
choice /C 123456X /N /M "Host / 客户端 [1-6/X]: "
set "SOMNIA_MENU_RESULT=%errorlevel%"
if "%SOMNIA_MENU_RESULT%"=="255" exit /b 2
if "%SOMNIA_MENU_RESULT%"=="7" exit /b 0
if "%SOMNIA_MENU_RESULT%"=="6" set "SOMNIA_SELECTED_HOST=windsurf"
if "%SOMNIA_MENU_RESULT%"=="5" set "SOMNIA_SELECTED_HOST=cursor"
if "%SOMNIA_MENU_RESULT%"=="4" set "SOMNIA_SELECTED_HOST=gemini"
if "%SOMNIA_MENU_RESULT%"=="3" set "SOMNIA_SELECTED_HOST=codex"
if "%SOMNIA_MENU_RESULT%"=="2" set "SOMNIA_SELECTED_HOST=claude"
if "%SOMNIA_MENU_RESULT%"=="1" set "SOMNIA_SELECTED_HOST=dsh"
if not defined SOMNIA_SELECTED_HOST exit /b 2
node "%~dp0bin\somnia.mjs" install %SOMNIA_SELECTED_HOST%
set "SOMNIA_COMMAND_RESULT=%errorlevel%"
if not "%SOMNIA_COMMAND_RESULT%"=="0" goto interactive_failure
echo Somnia command finished. / Somnia 命令已完成。
pause >nul
exit /b 0

:arguments
node "%~dp0bin\somnia.mjs" install %*
set "SOMNIA_COMMAND_RESULT=%errorlevel%"
if not "%SOMNIA_COMMAND_RESULT%"=="0" goto failure
echo Somnia command finished. / Somnia 命令已完成。
exit /b 0

:interactive_failure
echo Somnia setup failed. Review the error above. / Somnia 安装未成功，请查看上方错误。 1>&2
pause >nul
exit /b %SOMNIA_COMMAND_RESULT%

:failure
echo Somnia setup failed. Review the error above. / Somnia 安装未成功，请查看上方错误。 1>&2
exit /b %SOMNIA_COMMAND_RESULT%

:node_missing
echo Somnia needs Node.js 22 or later. / Somnia 需要 Node.js 22 或更高版本。 1>&2
if "%~1"=="" pause >nul
exit /b 1
