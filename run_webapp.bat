@echo off
rem KhaboKi web app launcher (Windows). Double-click this file.
setlocal
set "HERE=%~dp0"
set "RUCHI_MODEL_DIR=%HERE%model\BFRS-DR"
if "%RUCHI_LIVE_PROVIDERS%"=="" set "RUCHI_LIVE_PROVIDERS=1"
if "%RUCHI_PORT%"=="" set "RUCHI_PORT=4173"

where python >nul 2>nul || (echo Python was not found. Install Python 3.10+ and tick "Add python.exe to PATH". & pause & exit /b 1)
python -c "import torch, transformers, safetensors, numpy" 2>nul || (
  echo Installing the Python packages listed in requirements.txt ...
  python -m pip install -r "%HERE%requirements.txt" || (echo Package install failed. & pause & exit /b 1)
)

echo.
echo Starting KhaboKi on http://localhost:%RUCHI_PORT%   (close this window to stop)
start "" "http://localhost:%RUCHI_PORT%"
python "%HERE%webapp\server.py"
pause
