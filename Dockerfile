FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY frontend ./frontend

ENV MONURA_HOST=0.0.0.0
ENV MONURA_PORT=8000
ENV MONURA_DB_HOST=monura-db
ENV MONURA_DB_PORT=5432
ENV MONURA_DB_NAME=monura
ENV MONURA_DB_USER=monura
ENV MONURA_DB_PASSWORD=monura
ENV MONURA_DB_SSLMODE=disable

EXPOSE 8000

CMD ["python", "-m", "backend.app"]
