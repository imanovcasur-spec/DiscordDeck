@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Telefon USB ile bagliyken Android'de USB hata ayiklamayi acin.
echo Once PC'de ADB reverse komutunu calistirin:
echo adb reverse tcp:8765 tcp:8765
where adb >nul 2>nul
if %errorlevel%==0 adb reverse tcp:8765 tcp:8765
py -3 server.py --host 0.0.0.0 --port 8765
pause
