@echo off
chcp 65001 >nul
cd /d "%~dp0"
set /p COMPORT=Windows Bluetooth gelen COM portu (orn. COM6): 
py -3 server.py --host 0.0.0.0 --port 8765 --bluetooth-com %COMPORT%
pause
