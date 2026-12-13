import sys
import uvicorn
from fastapi import FastAPI, Request
from contextlib import asynccontextmanager
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from data_pipeline.prepare_data import DataPreparation
from api.v1.router import api_router
from database import SessionLocal, init_db
from services.db_service import reset_interrupted_training, sync_documents_from_disk
from settings import settings

# Windows consoles default to cp1252, which crashes on model output containing
# characters such as non-breaking hyphens. Force UTF-8 for stdout/stderr.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


# --- Data Preparation and Embeddings Setup ---
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize the SQLite schema and reconcile stored files/training state
    init_db()
    with SessionLocal() as db:
        state = reset_interrupted_training(db)
        sync_documents_from_disk(
            db, default_indexed=state.last_trained_at is not None
        )
    print(f"[OK] SQLite ready at {settings.database_url}")

    # Initialize data preparation and embeddings on startup
    app.state.data_preparation = DataPreparation()
    print("[OK] Embeddings initialized and ready")
    yield

app = FastAPI(lifespan=lifespan)

app.include_router(api_router, prefix="/api/v1")

# Mount static files
app.mount("/static", StaticFiles(directory="static"), name="static")

# Set up templates
templates = Jinja2Templates(directory="templates")


# --- Page Routes ---
@app.get("/")
async def upload(request: Request):
    return templates.TemplateResponse("upload.html", {"request": request})

@app.get("/chat")
async def chat(request: Request):
    return templates.TemplateResponse("chat.html", {"request": request})

@app.get("/health")
async def health_check():
    return {"status": "ok"}


if __name__ == '__main__':
    uvicorn.run(app, host="0.0.0.0", port=8000)