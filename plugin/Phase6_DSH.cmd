@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
set "NODE_DEBUG_NATIVE="
set "NODE_EXTRA_CA_CERTS="
set "NODE_TLS_REJECT_UNAUTHORIZED="
set "SSLKEYLOGFILE="
set "DSH_HOME="
set "NODE=node"
if defined SOUL_WORLD_NODE set "NODE=%SOUL_WORLD_NODE%"
if "%~1"=="" goto demo
if "%~1"=="--chat" goto demo
if "%~1"=="--self-test" goto check
if "%~1"=="--live" goto chat
if "%~1"=="--discord" goto dm
echo Phase6_DSH.cmd [--chat ^| --self-test ^| --live ^| --discord]
exit /b 2
:demo
"%NODE%" scripts\native-launch.mjs --chat --sample
goto finish
:check
"%NODE%" scripts\native-launch.mjs --self-test
goto finish
:chat
"%NODE%" scripts\native-launch.mjs --live
goto finish
:dm
"%NODE%" scripts\native-launch.mjs --discord
:finish
set "RESULT=%ERRORLEVEL%"
if not "%RESULT%"=="0" if "%~1"=="" pause
exit /b %RESULT%
