from fastapi import APIRouter
from api.v1.endpoints import upload, chat

api_router = APIRouter()

api_router.include_router(chat.router, prefix="/chat", tags=["Chat"])
api_router.include_router(upload.router, prefix="/upload", tags=["Knowledge Base"])
