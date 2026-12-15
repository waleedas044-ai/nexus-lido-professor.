from app.main import app
from workers import asgi

# Cloudflare Workers provides the ASGI server; no Uvicorn process is needed.
Default = asgi.entrypoint(app)
