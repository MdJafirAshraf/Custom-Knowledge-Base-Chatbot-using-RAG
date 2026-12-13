import os
import time
from collections import Counter
from datetime import datetime

from database import SessionLocal
from data_pipeline.prepare_data import DataPreparation
from services.db_service import mark_documents_indexed, update_training_state


def background_training_task(data_preparation: DataPreparation, upload_dir: str):
    """
    Long-running RAG indexing process in a separate thread.

    Rebuilds the FAISS index from every PDF in ``upload_dir``, refreshes the
    in-memory vector store, and records progress/documents in SQLite.
    """
    with SessionLocal() as db:
        try:
            update_training_state(
                db,
                is_training=True,
                progress=10,
                stage="Extracting pages...",
                message="Reading uploaded documents.",
            )

            pdf_files = [
                f
                for f in os.listdir(upload_dir)
                if f.lower().endswith(".pdf")
                and os.path.isfile(os.path.join(upload_dir, f))
            ]
            if not pdf_files:
                raise ValueError("No PDF files found to index.")

            time.sleep(0.2)

            update_training_state(db, stage="Preparing data...", progress=30)
            data = data_preparation.load_data_from_directory(
                upload_dir, file_extension=".pdf"
            )
            if not data:
                raise ValueError(
                    "No readable text could be extracted from the uploaded PDFs."
                )

            update_training_state(db, stage="Chunking documents...", progress=45)
            chunks = data_preparation.chunk_text(data)
            if not chunks:
                raise ValueError(
                    "No text chunks were produced from the uploaded PDFs."
                )

            chunk_counts = Counter(
                chunk.metadata.get("filename", "unknown") for chunk in chunks
            )

            update_training_state(db, stage="Embedding vectors...", progress=70)
            total_vectors = data_preparation.embedding_documents(
                chunks, data_preparation.embeddings
            )

            update_training_state(db, stage="Refreshing index...", progress=90)
            data_preparation.vectorstore = data_preparation.load_embeddings(
                data_preparation.embeddings
            )

            finished_at = datetime.now()
            update_training_state(
                db,
                is_training=False,
                progress=100,
                stage="Complete",
                message=(
                    f"Index updated successfully "
                    f"({total_vectors} vectors from {len(pdf_files)} files)."
                ),
                last_trained_at=finished_at,
                vectors_indexed=total_vectors,
                files_indexed=len(pdf_files),
            )
            mark_documents_indexed(db, chunk_counts, indexed_at=finished_at)

        except Exception as exc:
            db.rollback()
            update_training_state(
                db,
                is_training=False,
                progress=0,
                stage="Error",
                message=str(exc),
            )
