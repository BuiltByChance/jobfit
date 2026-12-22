@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "jobfit-backend\target\web\jobfit.jar" (
  echo Building JobFit for the isolated preview...
  call "%~dp0Build-JobFit.cmd"
  if errorlevel 1 goto failed
)
if /i "%~1"=="demo" (
  python -B -X utf8 jobfit-retrieval\preview.py --demo
) else (
  python -B -X utf8 jobfit-retrieval\preview.py
)
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Check Python 3.11+, Java 21 or 25, the current JAR and ports 18082 and 18765.
if not defined CI pause
popd
exit /b 1
