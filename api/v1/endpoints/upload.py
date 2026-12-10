import os
import configparser
import shutil
import threading
from fastapi import APIRouter, BackgroundTasks, File, Request, UploadFile
from fastapi.exceptions import HTTPException
from fastapi.responses import FileResponse

from services.upload_service import get_pdf_page_count, format_size, background_training_task

router = APIRouter()

config = configparser.ConfigParser()
config.read("config.cfg")

UPLOAD_DIR = config["app"]["upload_directory"]
os.makedirs(UPLOAD_DIR, exist_ok=True)

# Global state for training progress
training_state = {
    "is_training": False,
    "progress": 0,
    "stage": "Idle",
    "message": "Ready."
}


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
@router.get('/status')
async def api_status():
    return {
        "last_trained_at": config["training"]["last_trained_at"],
        "vectors_indexed": config["training"]["vectors_indexed"],
        "is_training": training_state["is_training"]
    }

@router.post('')
async def upload_files(files: list[UploadFile] = File(...)):
    uploaded_details = []

    for file in files:
        if not file.filename or not file.filename.lower().endswith('.pdf'):
            continue

        filename = os.path.basename(file.filename)
        file_path = _resolve_pdf_path(filename)
        contents = await file.read()
        if not contents:
            continue

        with open(file_path, 'wb') as f:
            f.write(contents)

        uploaded_details.append({
            "filename": filename,
            "pages": get_pdf_page_count(file_path),
            "size": format_size(os.path.getsize(file_path))
        })

    if not uploaded_details:
        raise HTTPException(status_code=400, detail="No valid PDF files were uploaded")

    return uploaded_details

@router.get('/info')
async def get_index_info():
    pdf_count = 0
    if os.path.exists(UPLOAD_DIR):
        pdf_count = len([
            f for f in os.listdir(UPLOAD_DIR)
            if f.lower().endswith('.pdf') and os.path.isfile(os.path.join(UPLOAD_DIR, f))
        ])

    return {
        "pdf_count": pdf_count,
        "embedding_model": config["models"]["embedding_model"],
        "llm_model": config["models"]["llm_model"],
        "last_trained_at": config["training"]["last_trained_at"],
        "vectors_indexed": config["training"]["vectors_indexed"],
        "no_of_files_to_train": config["training"]["no_of_files_to_train"],
        "free_space": format_size(shutil.disk_usage(UPLOAD_DIR).free),
        "total_space": format_size(shutil.disk_usage(UPLOAD_DIR).total)
    }

@router.get('/files')
async def list_files():
    files_data = []
    if os.path.exists(UPLOAD_DIR):
        for filename in sorted(os.listdir(UPLOAD_DIR)):
            filepath = os.path.join(UPLOAD_DIR, filename)
            if os.path.isfile(filepath) and filename.lower().endswith('.pdf'):
                stat = os.stat(filepath)
                files_data.append({
                    "filename": filename,
                    "size": format_size(stat.st_size),
                    "pages": get_pdf_page_count(filepath)
                })
    return files_data

@router.get('/chunks')
async def list_indexed_chunks(request: Request, limit: int = 30):
    """Return readable chunks currently stored in the FAISS index."""
    data_preparation = getattr(request.app.state, "data_preparation", None)
    if data_preparation is None:
        raise HTTPException(status_code=500, detail="Data preparation not initialized")

    try:
        return {"chunks": data_preparation.get_indexed_chunks(limit=limit)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.delete('/files/{filename}')
async def delete_file(filename: str):
    file_path = _resolve_pdf_path(filename)
    if os.path.exists(file_path):
        os.remove(file_path)
        return {"message": f"Deleted {filename}"}
    raise HTTPException(status_code=404, detail="File not found")

@router.get('/files/view/{filename}')
async def view_file(filename: str):
    file_path = _resolve_pdf_path(filename)
    if os.path.exists(file_path):
        return FileResponse(file_path, media_type="application/pdf")
    raise HTTPException(status_code=404, detail="File not found")

# --- Training Endpoints ---
@router.post('/train')
async def start_training(request: Request, background_tasks: BackgroundTasks):
    
    data_preparation = getattr(request.app.state, "data_preparation", None)
    if data_preparation is None:
        raise HTTPException(status_code=500, detail="Data preparation not initialized")
    
    if training_state["is_training"]:
        return {"message": "Training already in progress"}

    # Check if files exist
    files = [
        f for f in os.listdir(UPLOAD_DIR)
        if f.lower().endswith('.pdf') and os.path.isfile(os.path.join(UPLOAD_DIR, f))
    ]
    if not files:
        raise HTTPException(status_code=400, detail="No files to train")

    training_state.update({
        "is_training": True,
        "progress": 5,
        "stage": "Starting...",
        "message": "Training started."
    })

    # Run in background thread so we don't block the UI
    background_tasks.add_task(background_training_task, data_preparation, config, training_state, UPLOAD_DIR)

    return {"message": "Training started"}

@router.get('/train/status')
async def get_training_status():
    return training_state
