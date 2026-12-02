FROM python:3.15-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements-city.txt .
RUN python -m pip install --no-cache-dir -r requirements-city.txt
COPY streaky/ streaky/
COPY city/ city/
EXPOSE 8000
CMD ["python", "city/server.py"]
