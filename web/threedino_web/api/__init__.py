"""Die HTTP-Schnittstelle (REST/JSON). Jede Datei ist ein FastAPI-Router für einen Bereich.
Eine automatisch erzeugte Übersicht aller Routen gibt es im laufenden Server unter /api/docs."""
from . import auth_routes, models_routes, users_routes, wishlist_routes

ROUTERS = [auth_routes.router, users_routes.router, models_routes.router, wishlist_routes.router]
