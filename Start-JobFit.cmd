@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "jobfit-backend\target\web\jobfit.jar" (
  echo Building the application for the first time...
  call "%~dp0Build-JobFit.cmd"
  if errorlevel 1 goto failed
)
set "PROFILE=demo"
if exist ".secrets\mysql.properties" set "PROFILE=mysql"
if defined JOBFIT_DB_URL set "PROFILE=mysql"
if /i "%~1"=="demo" set "PROFILE=demo"
if /i "%~1"=="mysql" set "PROFILE=mysql"
if not defined JOBFIT_PORT set "JOBFIT_PORT=8080"
echo Starting JobFit with profile %PROFILE%. Open http://127.0.0.1:%JOBFIT_PORT%/ after startup.
echo Press Ctrl+C to stop the application.
cd /d "jobfit-backend" || goto failed
if defined JOBFIT_RANKER_URL goto java
if not exist "..\jobfit-retrieval\discovery.py" goto java
python -B -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if errorlevel 1 goto java
python -B -X utf8 "..\jobfit-retrieval\discovery.py" %PROFILE% --active
if errorlevel 1 goto failed
goto done
:java
java -jar "target\web\jobfit.jar" --spring.profiles.active=%PROFILE%
if errorlevel 1 goto failed
:done
popd
exit /b 0
:failed
echo JobFit could not start. Check Java, build tools, the chosen database and the port above.
popd
if not defined CI pause
exit /b 1
