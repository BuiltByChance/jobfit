#!/bin/sh
# Disposable, single-instance demo. Run from the extracted Linux bundle.
set -eu
cd "$(dirname "$0")"
unset JOBFIT_IMPORT_FILE JOBFIT_ADMIN_NAME JOBFIT_ADMIN_PASSWORD
unset SPRING_APPLICATION_JSON SPRING_CONFIG_ADDITIONAL_LOCATION SPRING_PROFILES_INCLUDE
port=${PORT:-8080}
case "$port" in
  ''|*[!0-9]*) echo 'PORT must be a number between 1 and 65535' >&2; exit 2 ;;
esac
if [ "${#port}" -gt 5 ] || [ "$port" -lt 1 ] || [ "$port" -gt 65535 ]; then
  echo 'PORT must be a number between 1 and 65535' >&2
  exit 2
fi
test -s jobfit.jar && test -s db/R__tour_opening.sql || {
  echo 'Missing the application or fictional jobs. Extract the entire bundle.' >&2
  exit 2
}
exec java -Xms48m -Xmx240m -XX:ActiveProcessorCount=2 -XX:+ExitOnOutOfMemoryError \
  -jar jobfit.jar --spring.config.location=classpath:/ --spring.profiles.active=demo \
  --jobfit.guided-demo=true --server.address="${JOBFIT_LISTEN:-127.0.0.1}" --server.port="$port" \
  --server.servlet.session.cookie.name=JOBFIT_WEB_TOUR --server.servlet.session.cookie.secure=true \
  --server.servlet.session.timeout=30m --server.tomcat.threads.max=30 --server.tomcat.threads.min-spare=2 \
  '--spring.datasource.url=jdbc:h2:mem:jobfit_cloud_tour;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1' \
  --spring.flyway.locations=classpath:db/migration,filesystem:db
