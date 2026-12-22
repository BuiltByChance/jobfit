@echo off
setlocal
set "ANSWERS="
set "SAMPLE="
if /i "%~1"=="demo" (
    set "SAMPLE=1"
    if not "%~2"=="" set "ANSWERS=%~f2"
) else (
    if not "%~1"=="" set "ANSWERS=%~f1"
)
pushd "%~dp0jobfit-retrieval" || exit /b 1
if not exist "..\data\private\" mkdir "..\data\private"
if not exist "..\data\private\tech.jsonl" set "SAMPLE=1"
set "DATA=..\data\private\tech.jsonl"
set "TOPICS=examples\families.json"
set "BASE=..\data\private\review"
set "AUDIT=--family-audit"
if defined SAMPLE (
    set "AUDIT="
    set "DATA=examples\jobs.jsonl"
    set "TOPICS=examples\judgments.json"
    set "BASE=..\data\private\review-sample"
)
echo Data: %DATA%
if defined ANSWERS goto evaluate
python -X utf8 -m jobfit_ir review --file "%DATA%" --topics "%TOPICS%" --seed 20261222 --out "%BASE%.html"
if errorlevel 1 goto failed
if not defined CI start "" "%BASE%.html"
goto done
:evaluate
python -X utf8 -m jobfit_ir evaluate --file "%DATA%" --topics "%ANSWERS%" --k 5 %AUDIT% --html "%BASE%-scores.html" --json "%BASE%-scores.json"
if errorlevel 1 goto failed
if not defined CI start "" "%BASE%-scores.html"
:done
popd
exit /b 0
:failed
echo Check Python 3.11+, input data, and the review file.
popd
if not defined CI pause
exit /b 1
