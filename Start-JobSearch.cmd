@echo off
setlocal
pushd "%~dp0jobfit-retrieval" || exit /b 1
set "DATA=examples\jobs.jsonl"
if exist "..\data\private\tech.jsonl" set "DATA=..\data\private\tech.jsonl"
if /i "%~1"=="demo" set "DATA=examples\jobs.jsonl"
echo Search data: %DATA%
echo Use with JobFit at http://127.0.0.1:8080/#/lab
python -X utf8 -m jobfit_ir serve --file "%DATA%"
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Could not start local search. Check Python 3.11+, the input file and port 8765.
popd
if not defined CI pause
exit /b 1
