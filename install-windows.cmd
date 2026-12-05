@echo off
setlocal
chcp 65001 >nul 2>&1
title Somnia Setup
where node >nul 2>&1
if errorlevel 1 goto node_missing
node -e "if (Number(process.versions.node.split('.')[0]) < 22) process.exit(1)"
if errorlevel 1 goto node_missing
if not "%~1"=="" goto arguments

node "%~dp0bin\somnia.mjs" setup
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
