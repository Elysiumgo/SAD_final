@echo off
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  python -m venv .venv || goto fail
)
.venv\Scripts\python.exe -c "import django, pycrdt, markdown_it" 2>nul
if errorlevel 1 (
  .venv\Scripts\python.exe -m pip install -r requirements.txt || goto fail
)
if not exist static\dist\app.js (
  call npm.cmd ci --no-audit --no-fund || goto fail
  call npm.cmd run build || goto fail
)
.venv\Scripts\python.exe manage.py migrate --noinput || goto fail
.venv\Scripts\python.exe manage.py seed_demo || goto fail
echo.
echo TeamFlow: http://127.0.0.1:8765/
echo Press Ctrl+C to stop the local server.
.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8765 --noreload
if errorlevel 1 goto fail
exit /b 0
:fail
echo Setup or server failed. Please read README.md.
pause
exit /b 1
