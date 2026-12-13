import os
import shutil

from celery.result import AsyncResult
from fastapi import APIRouter, BackgroundTasks, Depends, File, Request, UploadFile
from fastapi.exceptions import HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from database import get_db
from models import Document
from services.db_service import (
    delete_document,
    format_last_trained,
    get_training_state,
    update_training_state,
    upsert_document,
)
from services.file_utils import format_size, get_pdf_page_count
from services.upload_service import background_training_task
from settings import settings
from worker.celery_app import celery_app
from worker.tasks import process_document

router = APIRouter()

UPLOAD_DIR = settings.upload_directory
os.makedirs(UPLOAD_DIR, exist_ok=True)


def _resolve_pdf_path(filename: str) -> str:
    """Resolve a user supplied filename inside UPLOAD_DIR, rejecting traversal."""
    base = os.path.basename(filename)
    if base != filename or not base.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Invalid PDF filename")

    upload_root = os.path.realpath(UPLOAD_DIR)
    file_path = os.path.realpath(os.path.join(upload_root, base))
    if os.path.commonpath([upload_root, file_path]) != upload_root:
        raise HTTPException(status_code=400, detail="Invalid file path")
    return file_path


# --- API Endpoints ---
@router.get("/status")
def api_status(db: Session = Depends(get_db)):
    state = get_training_state(db)
    return {
        "last_trained_at": format_last_trained(state),
        "vectors_indexed": state.vectors_indexed,
        "is_training": state.is_training,
    }


@router.post("")
async def upload_files(
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    uploaded_details = []

    for file in files:
        if not file.filename or not file.filename.lower().endswith(".pdf"):
            continue

        filename = os.path.basename(file.filename)
        file_path = _resolve_pdf_path(filename)
        contents = await file.read()
        if not contents:
            continue

        with open(file_path, "wb") as f:
            f.write(contents)

        size_bytes = os.path.getsize(file_path)
        pages = get_pdf_page_count(file_path)
        upsert_document(db, filename, size_bytes=size_bytes, pages=pages)

        uploaded_details.append(
            {
                "filename": filename,
                "pages": pages,
                "size": format_size(size_bytes),
            }
        )

    if not uploaded_details:
        raise HTTPException(status_code=400, detail="No valid PDF files were uploaded")

    return uploaded_details


@router.get("/info")
def get_index_info(db: Session = Depends(get_db)):
    state = get_training_state(db)
    pdf_count = db.scalar(select(func.count()).select_from(Document)) or 0

    return {
        "pdf_count": pdf_count,
        "embedding_model": settings.embedding_model,
        "llm_model": settings.llm_model,
        "last_trained_at": format_last_trained(state),
        "vectors_indexed": state.vectors_indexed,
        "no_of_files_to_train": state.files_indexed,
        "free_space": format_size(shutil.disk_usage(UPLOAD_DIR).free),
        "total_space": format_size(shutil.disk_usage(UPLOAD_DIR).total),
    }


@router.get("/files")
def list_files(db: Session = Depends(get_db)):
    documents = db.scalars(select(Document).order_by(Document.filename)).all()
    return [
        {
            "filename": doc.filename,
            "size": format_size(doc.size_bytes),
            "pages": doc.pages,
            "chunks": doc.chunks,
            "is_indexed": doc.is_indexed,
        }
        for doc in documents
    ]


@router.get("/chunks")
def list_indexed_chunks(request: Request, limit: int = 30):
    """Return readable chunks currently stored in the FAISS index."""
    data_preparation = getattr(request.app.state, "data_preparation", None)
    if data_preparation is None:
        raise HTTPException(status_code=500, detail="Data preparation not initialized")

    try:
        return {"chunks": data_preparation.get_indexed_chunks(limit=limit)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.delete("/files/{filename}")
def delete_file(filename: str, db: Session = Depends(get_db)):
    file_path = _resolve_pdf_path(filename)

    removed_from_disk = False
    if os.path.exists(file_path):
        os.remove(file_path)
        removed_from_disk = True

    removed_from_db = delete_document(db, filename)
    if not removed_from_disk and not removed_from_db:
        raise HTTPException(status_code=404, detail="File not found")

    return {"message": f"Deleted {filename}"}


@router.get("/files/view/{filename}")
def view_file(filename: str):
    file_path = _resolve_pdf_path(filename)
    if os.path.exists(file_path):
        return FileResponse(file_path, media_type="application/pdf")
    raise HTTPException(status_code=404, detail="File not found")


# --- Training Endpoints ---
@router.post("/train")
def start_training(
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    data_preparation = getattr(request.app.state, "data_preparation", None)
    if data_preparation is None:
        raise HTTPException(status_code=500, detail="Data preparation not initialized")

    state = get_training_state(db)
    if state.is_training:
        return {"message": "Training already in progress"}

    files = [
        f
        for f in os.listdir(UPLOAD_DIR)
        if f.lower().endswith(".pdf") and os.path.isfile(os.path.join(UPLOAD_DIR, f))
    ]
    if not files:
        raise HTTPException(status_code=400, detail="No files to train")

    update_training_state(
        db,
        is_training=True,
        progress=5,
        stage="Starting...",
        message="Training started.",
    )

    # Run in background thread so we don't block the UI. Celery is optional;
    # a missing Redis broker must not prevent indexing from starting.
    print("Starting background training task...")
    task = process_document.apply_async(args=[UPLOAD_DIR])
    task_id = task.id

    return {"task_id": task_id, "message": "Training started"}


@router.get("/train/status")
def get_training_status(db: Session = Depends(get_db)):
    state = get_training_state(db)
    return {
        "is_training": state.is_training,
        "progress": state.progress,
        "stage": state.stage,
        "message": state.message,
    }


@router.get("/tasks/{task_id}")
def get_task_status(task_id: str):
    task = AsyncResult(task_id, app=celery_app)

    return {
        "task_id": task_id,
        "status": task.status,
        "result": task.result,
    }
