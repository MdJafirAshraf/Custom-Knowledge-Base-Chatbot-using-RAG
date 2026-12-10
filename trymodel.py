import os
from dotenv import load_dotenv

from langchain_groq import ChatGroq
from langchain_community.vectorstores import FAISS
from langchain_community.embeddings import HuggingFaceEmbeddings
from langchain.chains import RetrievalQA

load_dotenv()

GROQ_API_KEY = os.getenv("GROQ_API_KEY")

if not GROQ_API_KEY:
    raise ValueError("GROQ_API_KEY not found in environment variables")

# -------------------------
# Embeddings (BGE needs normalization TRUE)
# -------------------------
embeddings = HuggingFaceEmbeddings(
    model_name="BAAI/bge-small-en-v1.5",
    model_kwargs={"device": "cpu"},
    encode_kwargs={
        "normalize_embeddings": True,  # IMPORTANT for BGE
        "batch_size": 64
    }
)

# -------------------------
# Load FAISS
# -------------------------
VECTORSTORE_PATH = "vectorstore/faiss_vectorstore"

if not os.path.exists(VECTORSTORE_PATH):
    raise FileNotFoundError("FAISS vector store not found")

db = FAISS.load_local(
    VECTORSTORE_PATH,
    embeddings,
    allow_dangerous_deserialization=True
)

print(f"Loaded {db.index.ntotal} vectors")

# -------------------------
# Retriever
# -------------------------
retriever = db.as_retriever(
    search_type="mmr",
    search_kwargs={
        "k": 4,
        "fetch_k": 20
    }
)

# -------------------------
# Groq LLM (FIXED MODEL)
# -------------------------
llm = ChatGroq(
    model="llama-3.1-8b-instant",  # ✅ valid Groq model
    temperature=0.3,
    max_tokens=256,
    api_key=GROQ_API_KEY
)

# -------------------------
# Retrieval QA
# -------------------------
qa_chain = RetrievalQA.from_chain_type(
    llm=llm,
    chain_type="map_reduce",
    retriever=retriever,
    return_source_documents=True
)

# -------------------------
# Interactive Loop
# -------------------------
while True:
    user_input = input("\nEnter your question (or 'exit' to quit): ")
    if user_input.lower() == "exit":
        break

    result = qa_chain.invoke({"query": user_input})

    print("\nAnswer:\n", result["result"])
    print("\nSources:")
    for doc in result["source_documents"]:
        print("-", doc.metadata.get("source", "unknown"))

print("\nGoodbye 👋")
