@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
if not exist "demo\tour\db\R__tour_opening.sql" goto failed
if not exist "jobfit-backend\target\web\jobfit.jar" (
  echo Building JobFit for the guided demo...
  if not exist "Build-JobFit.cmd" goto failed
  call "%~dp0Build-JobFit.cmd"
  if errorlevel 1 goto failed
)

rem Scope this extra Flyway location to a disposable, loopback-only H2 process.
for /f "tokens=1 delims==" %%K in ('set SPRING_ 2^>nul') do set "%%K="
for /f "tokens=1 delims==" %%K in ('set JOBFIT_ 2^>nul') do set "%%K="
echo Open http://127.0.0.1:18084/ after startup. Use fictional details only.
echo Closing this window clears all demo accounts and data. Press Ctrl+C to stop.
java -jar "jobfit-backend\target\web\jobfit.jar" ^
  --spring.config.location=classpath:/ --spring.profiles.active=demo ^
  --server.address=127.0.0.1 --server.port=18084 ^
  --server.servlet.session.cookie.name=JOBFIT_TOUR_SESSION ^
  "--spring.datasource.url=jdbc:h2:mem:jobfit_tour;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH" ^
  "--spring.flyway.locations=classpath:db/migration,filesystem:demo/tour/db"
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Check Java, the Web JAR, demo\tour\db and port 18084.
popd
if not defined CI pause
exit /b 1
