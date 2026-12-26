@echo off
setlocal
pushd "%~dp0jobfit-retrieval" || exit /b 1
echo Use with JobFit at http://127.0.0.1:8080/#/lab
if /i "%~1"=="demo" (
  python -B -X utf8 -m jobfit_ir serve
) else (
  python -B -X utf8 -m jobfit_ir serve --daily
)
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Could not start local search. Check Python 3.11+, the input file and port 8765.
popd
if not defined CI pause
exit /b 1
