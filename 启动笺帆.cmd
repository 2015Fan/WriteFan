@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
for %%I in ("%~dp0.") do set "ROOT=%%~fI"
cd /d "%ROOT%"
title 笺帆
set "LOG=%TEMP%\jianfan-launch.log"
echo [%date% %time%] launch >> "%LOG%"

rem 已经在运行就不再开第二个
tasklist /fi "imagename eq textus.exe" 2>nul | find /i "textus.exe" >nul
if not errorlevel 1 (
  echo 笺帆已经在运行。想刷新界面，请先关掉它的窗口再双击本文件。
  ping -n 4 127.0.0.1 >nul
  exit /b 0
)

if not exist "node_modules" (
  echo 第一次启动，正在安装依赖，可能要好几分钟……
  call npm install
  if errorlevel 1 (
    echo 依赖安装失败。请确认已装好 Node.js，再在本目录手动执行 npm install 看报错。
    pause
    exit /b 1
  )
)

rem 写作服务（Vite 监听 1420）：没在跑就拉起来
call :portup
if not errorlevel 1 goto :vite_ready

echo 正在启动写作服务……
echo [%time%] ROOT=%ROOT% >> "%LOG%"
powershell -NoProfile -Command "Start-Process cmd -ArgumentList '/c','npm run dev > %TEMP%\jianfan-vite.log 2>&1' -WorkingDirectory '%ROOT%' -WindowStyle Hidden"
set /a wait_s=0
:wait_vite
call :portup
if not errorlevel 1 goto :vite_ready
set /a wait_s+=2
if !wait_s! geq 60 goto :vite_failed
ping -n 3 127.0.0.1 >nul
goto :wait_vite

:vite_ready
if not exist "src-tauri\target\debug\textus.exe" (
  echo 还没找到已构建的应用。请先在本目录执行一次 npm run tauri dev 生成它。
  pause
  exit /b 1
)

rem 需要远程调试时这样启动：启动笺帆.cmd debug
if /i "%~1"=="debug" set "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223"

start "" "src-tauri\target\debug\textus.exe"
exit /b 0

:vite_failed
echo.
echo 写作服务没能起来（端口 1420 无监听）。
echo 详细日志：%TEMP%\jianfan-vite.log
pause
exit /b 1

:portup
netstat -ano | findstr /c:":1420 " | findstr /i "LISTENING" >nul
exit /b %errorlevel%