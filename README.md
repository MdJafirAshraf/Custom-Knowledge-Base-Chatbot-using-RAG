# Custom Knowledge Base Chatbot (RAG)

Custom Knowledge Base Chatbot FastAPI app that provides a retrieval-augmented generation (RAG) chatbot using a local FAISS vectorstore.

## Features
- Upload documents via web UI and index them into a FAISS vectorstore
- Chat against your documents using a simple web interface
- SQLite persistence for document metadata, training state, and chat history

## Repo structure
- `app.py` — FastAPI app / main server (exposes the API and web UI)
- `settings.py` — application settings (database URL, paths, models)
- `database.py` — SQLAlchemy engine, session factory, and `get_db` dependency
- `models.py` — `Document`, `TrainingState`, and `ChatMessage` models
- `services/db_service.py` — small database operations used by the API
- `data_pipeline/prepare_data.py` — optional helper to (re)generate the vector index
- `vectorstore/faiss_vectorstore/index.faiss` — FAISS index used by the app
- `static/` and `templates/` — frontend assets and HTML

## Database
The app uses SQLite and creates the schema automatically on startup. The default
database is `storage/vaultrag.db`, configured in `config.cfg`:

```ini
[database]
url = sqlite:///./storage/vaultrag.db
```

Set the `DATABASE_URL` environment variable to override it. Tables:
- `documents` — uploaded PDF metadata (pages, size, chunks, index status)
- `training_state` — current/last indexing progress and vector counts
- `chat_messages` — per-client user/assistant history with sources

## Prerequisites
- Python 3.11+
- See `requirements.txt` for exact dependencies

## Setup
1. Create and activate a virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

2. Install dependencies:

```powershell
pip install -r requirements.txt
```

3. Data indexing

The app handles indexing and retrieval at runtime. You do not need to run `prepare_data.py` separately to start the server. Use `prepare_data.py` only if you want to manually rebuild the FAISS index from scratch.

## Run the app

Run with `uvicorn` (the `app` object is expected in `app.py`):

```powershell
uvicorn app:app --reload
```

Open http://127.0.0.1:8000/ in your browser. Use the upload page to add documents and then chat. No other scripts need to be run separately.

## Notes
 - The project uses a local FAISS index at `vectorstore/faiss_vectorstore/index.faiss` — back this up if you regenerate indexes.
 - The SQLite database lives in `storage/` and is excluded from git. Delete the file to reset metadata; it is recreated on the next startup.

## License
See the `LICENSE` file in the repository.
