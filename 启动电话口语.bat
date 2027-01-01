@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"
set "NO_PROXY=127.0.0.1,localhost"
set "OLLAMA_HOST=127.0.0.1:11434"
set "OLLAMA_KEEP_ALIVE=45m"
set "KMP_DUPLICATE_LIB_OK=TRUE"

:: 1. Ensure local Ollama GPU server is running on port 11434 (if installed)
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:11434/api/tags | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  where ollama >nul 2>nul
  if not errorlevel 1 (
    echo [VocaFlow] Starting local Ollama engine...
    start "" /B ollama serve >nul 2>&1
    timeout /t 2 /nobreak >nul
  ) else if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
    echo [VocaFlow] Starting local Ollama engine...
    start "" /B "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve >nul 2>&1
    timeout /t 2 /nobreak >nul
  )
)

:: 2. If VocaFlow server is already running on 8765, just open the browser directly
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:8765/api/line-status | Out-Null; exit 0 } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  echo [VocaFlow] Phone service already running - opening browser...
  start "" "http://127.0.0.1:8765"
  goto end
)

:: 3. Dynamically locate Python 3.10+ (PATH, Conda, LocalAppData, or standard install folders)
set "PY_BIN="

where python >nul 2>nul && (
  python -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && set "PY_BIN=python"
)

if not defined PY_BIN (
  for %%P in (
    "%CONDA_PREFIX%\python.exe"
    "%USERPROFILE%\anaconda3\python.exe"
    "%USERPROFILE%\miniconda3\python.exe"
    "%LOCALAPPDATA%\anaconda3\python.exe"
    "%LOCALAPPDATA%\miniconda3\python.exe"
  ) do (
    if not defined PY_BIN if exist "%%~P" (
      "%%~P" -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && set "PY_BIN=%%~P"
    )
  )
)

if not defined PY_BIN (
  for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
    if not defined PY_BIN if exist "%%~D\python.exe" (
      "%%~D\python.exe" -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && set "PY_BIN=%%~D\python.exe"
    )
  )
)

if not defined PY_BIN (
  for %%L in (C D E F) do (
    for %%N in (Anaconda3 Anaconda Miniconda3 Miniconda) do (
      if not defined PY_BIN if exist "%%L:\%%N\python.exe" (
        "%%L:\%%N\python.exe" -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && set "PY_BIN=%%L:\%%N\python.exe"
      )
    )
  )
)

if defined PY_BIN (
  echo [VocaFlow] Starting VocaFlow 2.0 Phone Server on http://127.0.0.1:8765 ...
  "%PY_BIN%" server.py --open --port 8765
  goto end
)

py -3 server.py --open --port 8765
:end
if errorlevel 1 pause
