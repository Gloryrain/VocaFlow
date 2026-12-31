@echo off
setlocal
cd /d "%~dp0"
for %%P in ("%CONDA_PREFIX%\python.exe" "%USERPROFILE%\anaconda3\python.exe" "%USERPROFILE%\miniconda3\python.exe" "C:\Anaconda3\python.exe" "D:\Anaconda\python.exe" "D:\Miniconda3\python.exe") do (
  if exist "%%~P" (
    "%%~P" -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && (
      "%%~P" server.py --open
      goto end
    )
  )
)
where python >nul 2>nul && (
  python -c "import sys;sys.exit(sys.version_info < (3,10))" 2>nul && (
    python server.py --open
    goto end
  )
)
py -3 server.py --open
:end
if errorlevel 1 pause
