from fastapi import APIRouter, Depends, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import HTTPException
from sqlalchemy.orm import Session

from database import get_db
from services.db_service import (
    add_chat_message,
    delete_chat_messages,
    list_chat_messages,
)

router = APIRouter()


def _client_id(payload: dict) -> str:
    return (str(payload.get("client_id") or "anonymous"))[:64]


@router.post("/message")
def api_chat(
    payload: dict,
    request: Request,
    db: Session = Depends(get_db),
):
    question = (payload.get("question") or "").strip()
    top_k = max(1, min(int(payload.get("top_k", 4)), 20))
    max_tokens = max(64, min(int(payload.get("max_tokens", 256)), 4096))
    temperature = max(0.0, min(float(payload.get("temperature", 0.3)), 2.0))

    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    if not hasattr(request.app.state, "data_preparation"):
        raise HTTPException(status_code=500, detail="Data preparation not initialized")

    client_id = _client_id(payload)
    add_chat_message(db, client_id, "user", question)

    try:
        result = request.app.state.data_preparation.answer_query(
            question,
            top_k=top_k,
            max_tokens=max_tokens,
            temperature=temperature,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    answer = result.get("answer", "")
    sources = jsonable_encoder(result.get("sources", []))
    add_chat_message(db, client_id, "assistant", answer, sources)

    return {"answer": answer, "sources": sources}


@router.get("/history")
def chat_history(
    client_id: str,
    limit: int = 100,
    db: Session = Depends(get_db),
):
    limit = max(1, min(limit, 500))
    messages = list_chat_messages(db, client_id[:64], limit=limit)
    return [
        {
            "id": message.id,
            "role": message.role,
            "content": message.content,
            "sources": message.sources,
            "created_at": message.created_at.isoformat(),
        }
        for message in messages
    ]


@router.post("/reset")
def reset_chat(client_id: str | None = None, db: Session = Depends(get_db)):
    deleted = delete_chat_messages(db, client_id[:64]) if client_id else 0
    return {"message": "Reset complete", "deleted": deleted}
