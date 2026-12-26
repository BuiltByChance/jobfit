FROM python:3.12-slim
WORKDIR /srv
COPY jobfit-retrieval/jobfit_ir/ ./jobfit_ir/
USER 10001:10001
ENTRYPOINT ["python", "-B", "-X", "utf8", "-m", "jobfit_ir.ranker", "--container"]
