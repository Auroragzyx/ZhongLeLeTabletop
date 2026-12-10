@echo off
chcp 65001 >nul
title 众乐乐桌游 - 局域网联机主机服务 (端口 7777)
echo ==============================================================
echo   正在启动《众乐乐桌游》本地局域网 (LAN) 联机主机服务...
echo ==============================================================

where python >nul 2>nul
if %errorlevel% equ 0 (
    start "众乐乐局域网服务" cmd /k python "%~dp0lan_server.py" --port 7777
    timeout /t 1 /nobreak >nul
    call "%~dp0启动游戏.bat"
    exit /b
)

where py >nul 2>nul
if %errorlevel% equ 0 (
    start "众乐乐局域网服务" cmd /k py "%~dp0lan_server.py" --port 7777
    timeout /t 1 /nobreak >nul
    call "%~dp0启动游戏.bat"
    exit /b
)

echo [提示] 未检测到本地 Python 环境，将直接启动游戏客户端（仍可通过同路由自动发现或互联网 P2P 联机）。
call "%~dp0启动游戏.bat"
