"""
WSGI config for sugbogo_backend project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/6.0/howto/deployment/wsgi/
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

application = get_wsgi_application()

# These services need the application to be set up first.
from apps.explorer_operations.explore_businesses.services.itinerary_preload_service import (
    start_itinerary_preload,
)

start_itinerary_preload()
