FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY services/agents/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY services/agents ./services/agents
COPY seed ./seed
ENV PYTHONPATH=/app/services/agents:/app
# Honour the port the platform hands us. Render, Cloud Run and friends inject
# PORT and health-check that port, so a hardcoded 8001 fails the check while the
# app itself looks healthy. 8001 stays the default for local and compose runs.
ENV PORT=8001
EXPOSE 8001
CMD ["sh", "-c", "exec uvicorn app.main:app --app-dir services/agents --host 0.0.0.0 --port ${PORT:-8001}"]
