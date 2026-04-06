FROM python:3.12-slim

WORKDIR /app

COPY backend ./backend
COPY frontend ./frontend

ENV MONURA_HOST=0.0.0.0
ENV MONURA_PORT=8000
ENV MONURA_DB_PATH=/app/data/food_storage.db

EXPOSE 8000

CMD ["python", "backend/app.py"]
