#!/bin/sh
# Run inside the built JobFit image, with networking disabled and no real credentials.
set -eu
cd /app
checked=0
reject() {
  pattern=$1
  shift
  status=0
  output=$(env "$@" /bin/sh ./serve.sh 2>&1) || status=$?
  if [ "$status" -ne 2 ]; then
    echo "Expected a configuration error for $pattern" >&2
    exit 1
  fi
  case "$output" in
    *TEST_VALUE_DO_NOT_PRINT*) echo 'A configuration value leaked to the log.' >&2; exit 1 ;;
    *"$pattern"*) checked=$((checked+1)) ;;
    *) echo "Unexpected diagnostic for $pattern" >&2; exit 1 ;;
  esac
}

reject 'JOBFIT_MODE' JOBFIT_MODE=unknown
reject 'Database settings' JOBFIT_DB_PASSWORD=TEST_VALUE_DO_NOT_PRINT
reject 'Database settings' JOBFIT_MODE=tour SPRING_DATASOURCE_URL=jdbc:other
reject 'PORT' PORT=99999
reject 'JOBFIT_DB_URL' JOBFIT_MODE=mysql
reject 'JOBFIT_DB_URL' JOBFIT_MODE=mysql JOBFIT_DB_URL=jdbc:h2:mem:test
reject 'JOBFIT_DB_URL' JOBFIT_MODE=mysql 'JOBFIT_DB_URL=jdbc:mysql://db:3306/?charset=utf8'
reject 'MySQL host' JOBFIT_MODE=mysql JOBFIT_DB_URL=jdbc:mysql:///test
reject 'MySQL host' JOBFIT_MODE=mysql JOBFIT_DB_URL=jdbc:mysql://user:TEST_VALUE_DO_NOT_PRINT@db/test
set -- JOBFIT_MODE=mysql JOBFIT_DB_URL=jdbc:mysql://db:3306/test
reject 'JOBFIT_DB_USER' "$@"
set -- "$@" JOBFIT_DB_USER=app
reject 'password' "$@"
reject 'not readable' "$@" JOBFIT_DB_PASSWORD_FILE=/missing-file
set -- "$@" JOBFIT_DB_PASSWORD=TEST_VALUE_DO_NOT_PRINT
reject 'only one' "$@" JOBFIT_DB_PASSWORD_FILE=/missing-file
reject 'PORT' "$@" PORT=-2
reject 'PORT' "$@" PORT=00000
reject 'PORT' "$@" PORT=65536
echo "PASS $checked invalid startup configurations"
