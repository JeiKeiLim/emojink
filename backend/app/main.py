from fastapi import FastAPI

from app.core.background import (
    shutdown_badge_evaluator_loop,
    start_badge_evaluator_loop,
)
from app.routers.analytics import router as analytics_router
from app.routers.auth import router as auth_router
from app.routers.badges import router as badges_router
from app.routers.links import router as links_router
from app.routers.profiles import router as profiles_router
from app.routers.reactions import router as reactions_router
from app.routers.redirect import router as redirect_router
from app.routers.trending import router as trending_router
from app.routes.share import router as share_router
from app.templating import templates

app = FastAPI(title="Emojink", description="Emoji URL Shortener API")
app.state.templates = templates
app.include_router(auth_router)
app.include_router(links_router)
app.include_router(analytics_router)
app.include_router(trending_router)
app.include_router(profiles_router)
app.include_router(reactions_router)
app.include_router(badges_router)
app.include_router(share_router)


@app.get("/api/health")
async def health_check():
    return {"status": "ok"}


@app.on_event("startup")
async def _on_startup() -> None:
    # Hourly badge evaluator loop (spec §F11 evaluation bullet 2a).
    start_badge_evaluator_loop()


@app.on_event("shutdown")
async def _on_shutdown() -> None:
    await shutdown_badge_evaluator_loop()


# Register redirect router AFTER /api routes so /api/* is matched first
app.include_router(redirect_router)
