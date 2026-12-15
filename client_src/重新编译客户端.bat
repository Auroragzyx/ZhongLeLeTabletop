@echo off
chcp 65001 >nul
set CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo 未找到系统自带 .NET Framework 编译器：%CSC%
  pause
  exit /b 1
)
echo 正在重新编译 众乐乐桌游客户端.exe ...
"%CSC%" /nologo /target:winexe /platform:x64 /optimize+ /win32icon:"%~dp0client_icon.ico" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /out:"%~dp0..\众乐乐桌游客户端.exe" "%~dp0ClientLauncher.cs"
if %errorlevel% equ 0 (
  echo 编译成功！已输出至：%~dp0..\众乐乐桌游客户端.exe
) else (
  echo 编译失败，请检查错误信息。
)
pause
