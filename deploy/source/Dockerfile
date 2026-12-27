# Context: a clean repository root. Run a disposable tour or connect to MySQL.
FROM node:24-bookworm-slim AS ui
WORKDIR /build/jobfit-frontend
COPY jobfit-frontend/package.json jobfit-frontend/pnpm-lock.yaml jobfit-frontend/pnpm-workspace.yaml ./
RUN npm install --global --no-fund --no-audit "$(node -p 'require("./package.json").packageManager')" \
    && pnpm install --frozen-lockfile
COPY jobfit-frontend/index.html jobfit-frontend/vite.config.ts jobfit-frontend/tsconfig.json ./
COPY jobfit-frontend/public/jobfit.svg public/
COPY jobfit-frontend/src/ src/
COPY demo/tour/练习简历.txt /build/demo/tour/
ARG JOBFIT_BASE=/
RUN pnpm exec vue-tsc --noEmit && pnpm exec vite build --base="${JOBFIT_BASE}"

FROM maven:3.9-eclipse-temurin-21 AS api
WORKDIR /build/jobfit-backend
COPY jobfit-backend/pom.xml ./
COPY jobfit-backend/src/main/java/ src/main/java/
COPY jobfit-backend/src/main/resources/skills.json src/main/resources/
COPY jobfit-backend/src/main/resources/review/ src/main/resources/review/
COPY jobfit-backend/src/main/resources/application.yml jobfit-backend/src/main/resources/application-demo.yml jobfit-backend/src/main/resources/application-mysql.yml src/main/resources/
COPY jobfit-backend/src/main/resources/db/migration/V*.sql src/main/resources/db/migration/
COPY --from=ui /build/jobfit-frontend/dist/ /build/jobfit-frontend/dist/
# Frontend updates invalidate the JAR layer. Keep public Maven artifacts on the
# builder across releases, outside the application image and outside settings.xml.
RUN --mount=type=cache,id=jobfit-web-maven,target=/root/.m2/repository,sharing=locked \
    mvn -B -ntp -Pweb -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=api /build/jobfit-backend/target/web/jobfit.jar ./
COPY deploy/tour/start.sh deploy/source/serve.sh ./
COPY demo/tour/db/R__tour_opening.sql ./db/
ENV JOBFIT_LISTEN=0.0.0.0
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "/app/serve.sh"]
