import os
import time
import datetime
from PyPDF2 import PdfReader
from data_pipeline.prepare_data import DataPreparation


def get_pdf_page_count(filepath):
    try:
        reader = PdfReader(filepath)
        return len(reader.pages)
    except Exception:
        return 0

def format_size(size):
    for unit in ['B', 'KB', 'MB', 'GB']:
        if size < 1024:
            return f"{size:.2f} {unit}"
        size /= 1024
    return f"{size:.2f} TB"

def background_training_task(data_preparation: DataPreparation, config, training_state: dict, UPLOAD_DIR: str):
    """
    Long-running RAG indexing process in a separate thread.

    Rebuilds the FAISS index from every PDF in UPLOAD_DIR and refreshes the
    in-memory vector store so chat picks up the new index without a restart.
    """
    try:
        training_state.update({
            "is_training": True,
            "progress": 10,
            "stage": "Extracting pages...",
            "message": "Reading uploaded documents."
        })

        pdf_files = [
            f for f in os.listdir(UPLOAD_DIR)
            if f.lower().endswith('.pdf') and os.path.isfile(os.path.join(UPLOAD_DIR, f))
        ]
        if not pdf_files:
            raise ValueError("No PDF files found to index.")

        time.sleep(0.2)

        training_state.update({"stage": "Preparing data...", "progress": 30})
        data = data_preparation.load_data_from_directory(UPLOAD_DIR, file_extension=".pdf")
        if not data:
            raise ValueError("No readable text could be extracted from the uploaded PDFs.")

        training_state.update({"stage": "Chunking documents...", "progress": 45})
        chunks = data_preparation.chunk_text(data)
        if not chunks:
            raise ValueError("No text chunks were produced from the uploaded PDFs.")

        training_state.update({"stage": "Embedding vectors...", "progress": 70})
        total_vectors = data_preparation.embedding_documents(chunks, data_preparation.embeddings)

        training_state.update({"stage": "Refreshing index...", "progress": 90})
        data_preparation.vectorstore = data_preparation.load_embeddings(data_preparation.embeddings)

        config["training"]["last_trained_at"] = datetime.datetime.now().strftime("%d-%m-%Y %H:%M")
        config["training"]["vectors_indexed"] = str(total_vectors)
        config["training"]["no_of_files_to_train"] = str(len(pdf_files))

        with open("config.cfg", "w") as f:
            config.write(f)

        training_state.update({
            "is_training": False,
            "progress": 100,
            "stage": "Complete",
            "message": f"Index updated successfully ({total_vectors} vectors from {len(pdf_files)} files)."
        })

    except Exception as e:
        training_state.update({
            "is_training": False,
            "progress": 0,
            "stage": "Error",
            "message": str(e)
        })
