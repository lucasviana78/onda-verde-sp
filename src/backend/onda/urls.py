from django.urls import path

from trafego.api import api

urlpatterns = [path('api/', api.urls)]
