
import os
import uuid
from pathlib import Path
from langchain_community.vectorstores import FAISS


class FAISSManager:

    def __init__(self, embeddings, storage_path="storage/users/user_001"):
        self.embeddings = embeddings
        self.storage_path = Path(storage_path)
        self.vectorstore_path = self.storage_path / "vectorstore"

        self.vectorstore_path.mkdir(parents=True, exist_ok=True)

        self.db = None

    def load_vectorstore(self):
        index_file = self.vectorstore_path / "index.faiss"

        if index_file.exists():
            self.db = FAISS.load_local(
                str(self.vectorstore_path),
                self.embeddings,
                allow_dangerous_deserialization=True
            )

        return self.db

    def embedding_documents(self, docs, document_id=None):
        if not docs:
            return 0

        document_id = document_id or str(uuid.uuid4())

        # Attach document-level metadata
        for chunk_id, doc in enumerate(docs):
            doc.metadata.update({
                "document_id": document_id,
                "chunk_id": chunk_id,
            })

        # Generate unique IDs for each chunk
        chunk_ids = [str(uuid.uuid4()) for _ in docs]

        # Load existing index or create a new one
        if self.db is None:
            self.load_vectorstore()

        if self.db is None:
            self.db = FAISS.from_documents(
                docs,
                self.embeddings,
                ids=chunk_ids
            )
        else:
            self.db.add_documents(
                docs,
                ids=chunk_ids
            )

        # Persist index
        self.db.save_local(str(self.vectorstore_path))

        return {
            "document_id": document_id,
            "chunks_added": len(docs),
            "total_vectors": self.db.index.ntotal
        }
