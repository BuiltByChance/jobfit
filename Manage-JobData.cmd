@echo off
setlocal
pushd "%~dp0jobfit-retrieval" || exit /b 1
python -B -X utf8 -m jobfit_ir.catalog manage
set "rc=%errorlevel%"
popd
if not defined CI pause
exit /b %rc%
