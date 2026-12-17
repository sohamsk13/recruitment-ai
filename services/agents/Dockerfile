FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY services/agents/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY services/agents ./services/agents
COPY seed ./seed
ENV PYTHONPATH=/app/services/agents:/app
EXPOSE 8001
CMD ["uvicorn", "app.main:app", "--app-dir", "services/agents", "--host", "0.0.0.0", "--port", "8001"]
