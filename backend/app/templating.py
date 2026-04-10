"""Shared Jinja2Templates instance.

Autoescape is ON (the FastAPI default). Iron laws 6 and 18 require that all
user-controlled fields rendered into the interstitial go through the default
autoescape — never use the ``| safe`` filter on link data.
"""

from __future__ import annotations

from pathlib import Path

from fastapi.templating import Jinja2Templates

TEMPLATES_DIR = Path(__file__).parent / "templates"
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
