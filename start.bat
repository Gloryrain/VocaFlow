@echo off
setlocal
cd /d "%~dp0"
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
  "%PY_BIN%" server.py --open
  goto end
)

py -3 server.py --open
:end
if errorlevel 1 pause
