@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 找不到 Node.js。请安装 Node.js 24 或更高版本后，再打开「心栖」。
  pause
  exit /b 1
)
node launch.mjs
if errorlevel 1 pause
