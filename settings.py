from pathlib import Path
import configparser

from dotenv import load_dotenv
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent
CONFIG_FILE = BASE_DIR / "config.cfg"
ENV_FILE = BASE_DIR / ".env"

load_dotenv(ENV_FILE)

_config = configparser.ConfigParser()
_config.read(CONFIG_FILE, encoding="utf-8")


def _config_value(section: str, option: str, fallback: str) -> str:
    return _config.get(section, option, fallback=fallback)


class Settings(BaseSettings):
    """Application settings.

    Values come from environment variables first, then ``config.cfg``.
    The SQLite URL is defined in the ``[database]`` section of config.cfg.
    """

    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = _config_value(
        "database", "url", "sqlite:///./storage/vaultrag.db"
    )
    database_echo: bool = False

    upload_directory: str = _config_value(
        "app", "upload_directory", "static/uploads"
    )
    embedding_model: str = _config_value(
        "models", "embedding_model", "BAAI/bge-small-en-v1.5"
    )
    llm_model: str = _config_value(
        "models", "llm_model", "openai/gpt-oss-20b"
    )
    vector_path: str = _config_value(
        "training", "vector_path", "vectorstore/faiss_vectorstore"
    )

    @field_validator("database_url")
    @classmethod
    def resolve_sqlite_url(cls, value: str) -> str:
        """Make relative SQLite paths independent of the working directory."""
        prefix = "sqlite:///"
        if value.startswith(prefix) and not value.startswith("sqlite:////"):
            raw_path = value[len(prefix):].split("?", 1)[0]
            if raw_path and raw_path != ":memory:" and not Path(raw_path).is_absolute():
                value = prefix + (BASE_DIR / raw_path).as_posix()
        return value

    @field_validator("upload_directory", "vector_path")
    @classmethod
    def resolve_project_path(cls, value: str) -> str:
        path = Path(value)
        return str(path if path.is_absolute() else BASE_DIR / path)


settings = Settings()
