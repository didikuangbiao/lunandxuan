FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY companions.py accounts.py migrate.py main.py studio.py push.py manage.py idempotent.py schema.sql questions.json ./
RUN python -c "import main, manage, idempotent"
ENV DATA_DIR=/data
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000","--no-access-log"]
