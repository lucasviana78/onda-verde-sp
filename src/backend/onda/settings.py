import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SECRET_KEY = os.environ.get('DJANGO_SECRET', 'onda-verde-apenas-poc-local')
DEBUG = os.environ.get('DJANGO_DEBUG') == '1'
ALLOWED_HOSTS = ['*']  # POC local, atrás do nginx do docker compose
INSTALLED_APPS = ['django.contrib.contenttypes', 'trafego']
MIDDLEWARE = []
ROOT_URLCONF = 'onda.urls'
WSGI_APPLICATION = 'onda.wsgi.application'
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'HOST': os.environ.get('DB_HOST', 'db'),
        'NAME': os.environ.get('DB_NAME', 'onda'),
        'USER': os.environ.get('DB_USER', 'onda'),
        'PASSWORD': os.environ.get('DB_PASSWORD', 'onda'),
    }
}
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True
TIME_ZONE = 'America/Sao_Paulo'
DATA_UPLOAD_MAX_MEMORY_SIZE = 10_000_000
