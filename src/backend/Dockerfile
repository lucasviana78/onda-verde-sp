FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn onda.wsgi -b 0.0.0.0:8000 --worker-class gthread --workers 2 --threads 6 --timeout 90"]
