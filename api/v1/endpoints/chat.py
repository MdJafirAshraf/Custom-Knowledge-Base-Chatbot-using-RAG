from fastapi import APIRouter, Request
from fastapi.exceptions import HTTPException

router = APIRouter()


@router.post('/message')
async def api_chat(payload: dict, request: Request):
    question = (payload.get('question') or '').strip()
    top_k = max(1, min(int(payload.get('top_k', 4)), 20))
    max_tokens = max(64, min(int(payload.get('max_tokens', 256)), 4096))
    temperature = max(0.0, min(float(payload.get('temperature', 0.3)), 2.0))

    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty")

    if not hasattr(request.app.state, 'data_preparation'):
        raise HTTPException(status_code=500, detail="Data preparation not initialized")

    try:
        result = request.app.state.data_preparation.answer_query(
            question,
            top_k=top_k,
            max_tokens=max_tokens,
            temperature=temperature
        )
        return {"answer": result.get('answer', ''), "sources": result.get('sources', [])}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post('/reset')
async def reset_chat(client_id: str = None):
    return {"message": "Reset complete"}
