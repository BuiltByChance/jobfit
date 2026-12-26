FROM node:24-bookworm-slim AS node
FROM python:3.12-slim
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /srv/jobfit-retrieval
COPY jobfit-retrieval/jobfit_ir/ ./jobfit_ir/
COPY jobfit-frontend/src/skills.ts /srv/jobfit-frontend/src/
COPY jobfit-frontend/scripts/board-skills.mjs /srv/jobfit-frontend/scripts/
COPY jobfit-backend/src/main/resources/skills.json /srv/jobfit-backend/src/main/resources/
USER 10001:10001
RUN python -B -X utf8 -m jobfit_ir.refresh --help >/dev/null && \
    node /srv/jobfit-frontend/scripts/board-skills.mjs </dev/null
ENTRYPOINT ["python", "-B", "-X", "utf8", "-m", "jobfit_ir.refresh"]
CMD ["serve"]
