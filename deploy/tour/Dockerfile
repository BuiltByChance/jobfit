# Build in the generated bundle, outside the source tree.
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY jobfit.jar start.sh ./
COPY db/R__tour_opening.sql ./db/
ENV JOBFIT_LISTEN=0.0.0.0
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "/app/start.sh"]
