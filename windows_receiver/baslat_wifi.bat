@echo off
chcp 65001 >nul
cd /d "%~dp0"
py -3 server.py --host 0.0.0.0 --port 8765
pause
