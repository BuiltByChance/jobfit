#!/bin/sh
# Two explicit storage policies. Never replace a failed database with an empty demo.
set -eu
cd "$(dirname "$0")"

fail() { printf '%s\n' "$1" >&2; exit 2; }
unset JOBFIT_IMPORT_FILE JOBFIT_ADMIN_NAME JOBFIT_ADMIN_PASSWORD
case "${JOBFIT_MODE-tour}" in
  tour)
    if [ -n "${JOBFIT_DB_URL+x}${JOBFIT_DB_USER+x}${JOBFIT_DB_PASSWORD+x}${JOBFIT_DB_PASSWORD_FILE+x}${SPRING_DATASOURCE_URL+x}" ]; then
      fail 'Database settings found. Set JOBFIT_MODE=mysql or remove database settings for the tour.'
    fi
    exec /bin/sh ./start.sh
    ;;
  mysql) ;;
  *) fail 'JOBFIT_MODE must be tour or mysql.' ;;
esac

url=${JOBFIT_DB_URL:-}
case "${url%%\?*}" in
  jdbc:mysql:///*|*@*) fail 'Use a MySQL host without embedded credentials.' ;;
  jdbc:mysql://?*/?*) ;;
  *) fail 'Set JOBFIT_DB_URL to a MySQL JDBC URL with an explicit database.' ;;
esac
[ -n "${JOBFIT_DB_USER:-}" ] || fail 'Set JOBFIT_DB_USER.'
if [ -n "${JOBFIT_DB_PASSWORD_FILE+x}" ]; then
  [ -z "${JOBFIT_DB_PASSWORD+x}" ] || fail 'Use only one database password source.'
  [ -f "$JOBFIT_DB_PASSWORD_FILE" ] && [ -r "$JOBFIT_DB_PASSWORD_FILE" ] || fail 'The database password file is not readable.'
  JOBFIT_DB_PASSWORD=$(cat "$JOBFIT_DB_PASSWORD_FILE")
  export JOBFIT_DB_PASSWORD
fi
[ -n "${JOBFIT_DB_PASSWORD:-}" ] || fail 'Set a database password or mount a password file.'
port=${PORT:-8080}
case "$port" in
  *[!0-9]*) fail 'Invalid PORT.' ;;
esac
if [ "${#port}" -gt 5 ] || [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
  fail 'PORT must be between 1 and 65535.'
fi

# The mysql profile reads JOBFIT_DB_* from the environment. Do not put passwords in argv.
unset SPRING_APPLICATION_JSON SPRING_CONFIG_ADDITIONAL_LOCATION SPRING_PROFILES_INCLUDE
unset SPRING_DATASOURCE_URL SPRING_DATASOURCE_USERNAME SPRING_DATASOURCE_PASSWORD
exec java -Xms48m -Xmx240m -XX:ActiveProcessorCount=2 -XX:+ExitOnOutOfMemoryError \
  -jar jobfit.jar --spring.config.location=classpath:/ --spring.profiles.active=mysql \
  --jobfit.guided-demo=false --spring.flyway.locations=classpath:db/migration \
  --server.address="${JOBFIT_LISTEN:-0.0.0.0}" --server.port="$port" \
  --server.servlet.session.cookie.name=JOBFIT_WEB_SESSION --server.servlet.session.cookie.secure=true \
  --server.tomcat.threads.max=30 --server.tomcat.threads.min-spare=2
