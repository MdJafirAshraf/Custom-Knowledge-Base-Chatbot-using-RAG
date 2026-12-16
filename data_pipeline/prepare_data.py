import os
import uuid
import configparser
from langchain.chains import RetrievalQA
from langchain_core.documents import Document
from langchain_community.vectorstores import FAISS
from langchain_community.embeddings import HuggingFaceEmbeddings
from langchain.text_splitter import RecursiveCharacterTextSplitter
from langchain_groq import ChatGroq

from dotenv import load_dotenv
load_dotenv()

class DataPreparation:

    # Initialize embeddings
    def __init__(self):
        self.GROQ_API_KEY = os.getenv("GROQ_API_KEY")
        self.app_config = configparser.ConfigParser()
        self.app_config.read("config.cfg")
        self.llm_model = os.getenv(
            "GROQ_MODEL",
            self.app_config.get("models", "llm_model", fallback="openai/gpt-oss-20b")
        )
        self.embeddings = HuggingFaceEmbeddings(
            model_name="BAAI/bge-small-en-v1.5",
            model_kwargs={"device": "cpu"},
            encode_kwargs={
                "normalize_embeddings": True,
                "batch_size": 64
            }
        )

        # Check if vector store exists and load it
        if os.path.exists("vectorstore/faiss_vectorstore"):
            self.vectorstore = FAISS.load_local(
                folder_path="vectorstore/faiss_vectorstore",
                embeddings=self.embeddings,
                allow_dangerous_deserialization=True
            )
            print(self.vectorstore.index.ntotal, "documents loaded from the vector store")

        else:
            print("No existing vector store found. Please run the data preparation process to create one.")
    
    # Load data from directory
    def load_data_from_directory(self, directory_path, file_extension=".txt"):        
        documents = []
        if os.path.exists(directory_path):
            for filename in os.listdir(directory_path):
                if filename.endswith(file_extension):
                    document_id = str(uuid.uuid4())

                    if file_extension == ".txt":
                        from langchain_community.document_loaders import TextLoader
                        file_path = os.path.join(directory_path, filename)
                        loader = TextLoader(file_path)

                    elif file_extension == ".pdf":
                        from langchain_community.document_loaders import PyPDFLoader
                        file_path = os.path.join(directory_path, filename)
                        loader = PyPDFLoader(file_path)

                    else:
                        raise ValueError("Unsupported file format")

                    loaded_docs = loader.load()
                    for doc in loaded_docs:
                        doc.metadata.update({
                            "document_id": document_id,
                            "filename": filename,
                            "file_type": file_extension,
                        })
                    documents.extend(loaded_docs)
        else:
            print(f"Directory {directory_path} does not exist.")

        return documents
            
    # Chunk text
    def chunk_text(self, data, chunk_size=600, chunk_overlap=100):
        text_splitter = RecursiveCharacterTextSplitter.from_tiktoken_encoder(
            encoding_name="cl100k_base",
            chunk_size=chunk_size,
            chunk_overlap=chunk_overlap,
            separators=["\n\n", "\n", " ", ""],
            add_start_index=True
        )

        chunks = text_splitter.split_documents(data)
        
        counters = {}
        for chunk in chunks:
            document_id = chunk.metadata.get("document_id")
            index = counters.get(document_id, 0)
            chunk.metadata.update({
                "chunk_id": str(uuid.uuid4()),
                "chunk_index": index
            })

            counters[document_id] = index + 1

        return chunks

    # Embed documents and save to FAISS vector store
    def embedding_documents(self, chunks, embeddings=None):
        use_embeddings = embeddings or self.embeddings
        index_path = "vectorstore/faiss_vectorstore"

        chunk_ids = [
            chunk.metadata["chunk_id"]
            for chunk in chunks
        ]

        if os.path.exists(os.path.join(index_path, "index.faiss")):
            db = FAISS.load_local(index_path, use_embeddings, allow_dangerous_deserialization=True)
            db.add_documents(documents=chunks, ids=chunk_ids)
        else:
            db = FAISS.from_documents(documents=chunks, embedding=use_embeddings, ids=chunk_ids)

        db.save_local(index_path)
        return db.index.ntotal

    # Load embeddings from FAISS vector store
    def load_embeddings(self, embeddings=None):
        use_embeddings = embeddings if embeddings is not None else self.embeddings
        db = FAISS.load_local("vectorstore/faiss_vectorstore", use_embeddings, allow_dangerous_deserialization=True)
        print(db.index.ntotal, "documents loaded from the vector store")
        return db

    # Return readable chunks currently stored in the index (used by the chunks inspector)
    def get_indexed_chunks(self, limit=30):
        if not hasattr(self, 'vectorstore'):
            return []

        docstore = getattr(self.vectorstore, 'docstore', None)
        raw_docs = getattr(docstore, '_dict', {}) if docstore is not None else {}

        chunks = []
        for doc in list(raw_docs.values())[:max(0, limit)]:
            meta = getattr(doc, 'metadata', {}) or {}
            text = getattr(doc, 'page_content', '') or ''
            source_path = meta.get('source') or meta.get('filename') or 'unknown'
            chunks.append({
                'file': os.path.basename(source_path),
                'page': int(meta.get('page', 0)) + 1 if str(meta.get('page', '')).isdigit() else meta.get('page', 1),
                'score': None,
                'text': text[:1000]
            })
        return chunks

    # Answer query using the RetrievalQA chain
    def answer_query(self, query, top_k=4, max_tokens=256, temperature=0.3):
        if not hasattr(self, 'vectorstore'):
            raise ValueError("Vector store is not initialized. Please ensure the vector store is loaded.")

        # Compute similarity scores separately so the UI can show how close each chunk is.
        score_map = {}
        try:
            scored_docs = self.vectorstore.similarity_search_with_score(query, k=top_k, fetch_k=20)
            for doc, distance in scored_docs:
                # FAISS returns L2 distance. Normalize to a friendlier 0..1 similarity.
                similarity = max(0.0, min(1.0, 1.0 - (float(distance) / 2.0)))
                score_map[doc.page_content] = round(similarity, 3)
        except Exception as exc:
            print(f"Could not compute similarity scores: {exc}")

        llm_kwargs = {}
        if "gpt-oss" in self.llm_model.lower():
            llm_kwargs["reasoning_effort"] = os.getenv("GROQ_REASONING_EFFORT", "low")

        llm = ChatGroq(
            model=self.llm_model,
            temperature=temperature,
            max_tokens=max_tokens,
            api_key=self.GROQ_API_KEY,
            model_kwargs=llm_kwargs or None
        )

        retriever = self.vectorstore.as_retriever(search_type="similarity", search_kwargs={"k": top_k,"fetch_k": 20})
        qa_chain = RetrievalQA.from_chain_type(
            llm=llm,
            chain_type="stuff",
            retriever=retriever,
            return_source_documents=True
        )

        result = qa_chain({"query": query})
        answer = result.get("result", "")
        src_docs = result.get("source_documents", [])
        print(f"Retrieved {len(src_docs)} source documents.")

        if not (answer or "").strip():
            answer = ("I could not generate an answer from the retrieved chunks. "
                      "Try increasing Max Output Tokens or rephrasing your question.")

        # Normalize source documents (handle both Document objects and plain dicts)
        sources = []
        for doc in (src_docs or []):
            if isinstance(doc, dict):
                meta = doc.get('metadata', {}) or {}
                text = doc.get('page_content') or doc.get('text') or ''
            else:
                meta = getattr(doc, 'metadata', {}) or {}
                text = getattr(doc, 'page_content', '') or ''

            source_path = meta.get('source') or meta.get('filename') or 'unknown'
            page = meta.get('page', 0)
            page = int(page) + 1 if str(page).isdigit() else page
            sources.append({
                'file': os.path.basename(source_path),
                'page': page,
                'score': score_map.get(text, meta.get('score', 0)),
                'text': text[:1000]
            })

        return {'answer': answer, 'sources': sources}

if __name__ == "__main__":
    prepare_data = DataPreparation()
    embeddings = prepare_data.embeddings
    query = "tell me about the document"

    if not os.path.exists("vectorstore/faiss_vectorstore"):
        print("Vector store not found, preparing data...")
        data = prepare_data.load_data_from_directory("static/uploads", file_extension=".pdf")
        chunks = prepare_data.chunk_text(data)
        prepare_data.embedding_documents(chunks, embeddings)
        print("Data preparation completed.")
    else:
        print("Vector store found, skipping data preparation.")
        db = prepare_data.load_embeddings(embeddings)
        answer = prepare_data.answer_query(query)
        print("Answer:", answer['answer'])
