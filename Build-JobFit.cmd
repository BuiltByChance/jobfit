@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
rem Keep deployment settings out of the build and its H2 integration tests.
rem SETLOCAL restores them when a caller starts its regular application.
for /f "tokens=1 delims==" %%K in ('set SPRING_ 2^>nul') do set "%%K="
for /f "tokens=1 delims==" %%K in ('set JOBFIT_ 2^>nul') do set "%%K="
set "WEB_TARGET=web"
set "WEB_PROFILES=web"
if /i "%~1"=="tour" (
  set "WEB_TARGET=tour"
  set "WEB_PROFILES=web,tour"
)
rem Reuse optional project caches when present. A fresh clone uses normal package manager defaults.
if exist "work\pnpm\" set "PNPM_HOME=%CD%\work\pnpm"
if exist "work\store\" set "PNPM_CONFIG_STORE_DIR=%CD%\work\store"
set "MVN_LOCAL="
if exist "work\m2\" set "MVN_LOCAL=-Dmaven.repo.local=%CD%\work\m2"
cd /d "jobfit-frontend" || goto failed
call pnpm install --frozen-lockfile
if errorlevel 1 goto failed
call pnpm test
if errorlevel 1 goto failed
call pnpm build
if errorlevel 1 goto failed
if not exist "dist\index.html" goto failed
cd /d "..\jobfit-backend" || goto failed
if defined MVN_LOCAL (
  call mvn -B -ntp -P%WEB_PROFILES% clean package "%MVN_LOCAL%"
) else (
  call mvn -B -ntp -P%WEB_PROFILES% clean package
)
if errorlevel 1 goto failed
if not exist "target\%WEB_TARGET%\jobfit.jar" goto failed
echo Built jobfit-backend\target\%WEB_TARGET%\jobfit.jar
popd
exit /b 0
:failed
echo Build failed. Check the errors above and the tool requirements in README.md.
popd
exit /b 1
