import configparser
import datetime
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from models import ChatMessage, Document, TrainingState
from services.file_utils import get_pdf_page_count
from settings import BASE_DIR, settings


def _parse_datetime(value: str | None) -> datetime.datetime | None:
    if not value:
        return None
    for fmt in ("%d-%m-%Y %H:%M", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.datetime.strptime(value.strip(), fmt)
        except (TypeError, ValueError):
            continue
    return None


def _seed_training_state_from_config() -> TrainingState:
    parser = configparser.ConfigParser()
    parser.read(BASE_DIR / "config.cfg", encoding="utf-8")
    section = parser["training"] if parser.has_section("training") else {}

    def value(key: str, fallback: str = "0") -> str:
        return section.get(key, fallback) if section else fallback

    return TrainingState(
        id=1,
        vectors_indexed=int(value("vectors_indexed") or 0),
        files_indexed=int(value("no_of_files_to_train") or 0),
        last_trained_at=_parse_datetime(value("last_trained_at", "")),
    )


def get_training_state(db: Session) -> TrainingState:
    """Return the singleton training row, creating it from config on first use."""
    state = db.get(TrainingState, 1)
    if state is not None:
        return state

    state = _seed_training_state_from_config()
    db.add(state)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        state = db.get(TrainingState, 1) or _seed_training_state_from_config()
        db.add(state)
        db.commit()
    db.refresh(state)
    return state


def update_training_state(db: Session, **fields) -> TrainingState:
    state = get_training_state(db)
    for key, value in fields.items():
        if hasattr(state, key):
            setattr(state, key, value)
    db.commit()
    db.refresh(state)
    return state


def reset_interrupted_training(db: Session) -> TrainingState:
    """Clear a training flag left behind when the server stopped mid-run."""
    state = get_training_state(db)
    if state.is_training:
        state.is_training = False
        state.progress = 0
        state.stage = "Idle"
        state.message = "Training was interrupted by a server restart."
        db.commit()
        db.refresh(state)
    return state


def format_last_trained(state: TrainingState) -> str | None:
    if state.last_trained_at is None:
        return None
    return state.last_trained_at.strftime("%d-%m-%Y %H:%M")


def sync_documents_from_disk(db: Session, default_indexed: bool = False) -> None:
    """Reconcile the documents table with the PDFs on disk."""
    upload_dir = Path(settings.upload_directory)
    upload_dir.mkdir(parents=True, exist_ok=True)

    disk_files = {
        path.name: path
        for path in upload_dir.iterdir()
        if path.is_file() and path.suffix.lower() == ".pdf"
    }
    existing = {doc.filename: doc for doc in db.scalars(select(Document)).all()}
    first_sync = not existing

    for filename, path in disk_files.items():
        stat = path.stat()
        doc = existing.pop(filename, None)
        if doc is None:
            db.add(
                Document(
                    filename=filename,
                    pages=get_pdf_page_count(path),
                    size_bytes=stat.st_size,
                    is_indexed=default_indexed and first_sync,
                )
            )
            continue

        if doc.size_bytes != stat.st_size:
            doc.pages = get_pdf_page_count(path)
            doc.size_bytes = stat.st_size
            doc.chunks = 0
            doc.is_indexed = False
            doc.indexed_at = None

    for missing in existing.values():
        db.delete(missing)

    db.commit()


def get_document(db: Session, filename: str) -> Document | None:
    return db.scalar(select(Document).where(Document.filename == filename))


def upsert_document(
    db: Session, filename: str, size_bytes: int, pages: int
) -> Document:
    doc = get_document(db, filename)
    if doc is None:
        doc = Document(filename=filename)
        db.add(doc)

    doc.pages = pages
    doc.size_bytes = size_bytes
    doc.chunks = 0
    doc.is_indexed = False
    doc.indexed_at = None
    db.commit()
    db.refresh(doc)
    return doc


def delete_document(db: Session, filename: str) -> bool:
    doc = get_document(db, filename)
    if doc is None:
        return False
    db.delete(doc)
    db.commit()
    return True


def mark_documents_indexed(
    db: Session,
    chunk_counts: dict[str, int],
    indexed_at: datetime.datetime | None = None,
) -> None:
    indexed_at = indexed_at or datetime.datetime.now()
    for doc in db.scalars(select(Document)).all():
        count = chunk_counts.get(doc.filename, 0)
        doc.chunks = count
        doc.is_indexed = count > 0
        doc.indexed_at = indexed_at if count > 0 else None
    db.commit()


def add_chat_message(
    db: Session,
    client_id: str,
    role: str,
    content: str,
    sources: list | None = None,
) -> ChatMessage:
    message = ChatMessage(
        client_id=client_id,
        role=role,
        content=content,
        sources=sources,
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return message


def list_chat_messages(
    db: Session, client_id: str, limit: int = 100
) -> list[ChatMessage]:
    return list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.client_id == client_id)
            .order_by(ChatMessage.id.asc())
            .limit(limit)
        ).all()
    )


def delete_chat_messages(db: Session, client_id: str) -> int:
    result = db.execute(
        delete(ChatMessage).where(ChatMessage.client_id == client_id)
    )
    db.commit()
    return result.rowcount or 0
