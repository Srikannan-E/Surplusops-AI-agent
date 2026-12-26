from __future__ import annotations

from pathlib import Path
from urllib.parse import urlsplit

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        extra="ignore",
        case_sensitive=False,
    )

    data_dir: Path = BACKEND_DIR / "data"
    database_url: str | None = None
    public_base_url: str | None = None
    simulation_mode: bool = True
    demo_admin_token: str | None = None
    portal_capability_secret: str | None = None
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    environment: str = "development"
    static_dir: Path = Path("/app/static")

    @field_validator("public_base_url")
    @classmethod
    def validate_public_base_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        normalized = value.strip().rstrip("/")
        parsed = urlsplit(normalized)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("PUBLIC_BASE_URL must be an absolute http(s) URL.")
        if parsed.path or parsed.query or parsed.fragment:
            raise ValueError("PUBLIC_BASE_URL must contain only the public origin.")
        return normalized

    @model_validator(mode="after")
    def require_production_admin_token(self) -> "Settings":
        is_production = self.environment.casefold() == "production"
        if "data_dir" not in self.model_fields_set and is_production:
            self.data_dir = Path("/data")
        if is_production:
            if not self.demo_admin_token or len(self.demo_admin_token) < 32:
                raise ValueError("DEMO_ADMIN_TOKEN must contain at least 32 characters in production.")
            if not self.portal_capability_secret or len(self.portal_capability_secret) < 32:
                raise ValueError("PORTAL_CAPABILITY_SECRET must contain at least 32 characters in production.")
        return self

    @property
    def allowed_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.allowed_origins.split(",") if origin.strip()]

    @property
    def sqlite_path(self) -> Path:
        if not self.database_url:
            return self.data_dir / "surplusops.sqlite3"
        prefix = "sqlite:///"
        if not self.database_url.startswith(prefix):
            raise ValueError(
                "DATABASE_URL currently supports SQLite only; PostgreSQL support is planned for the SQLAlchemy migration."
            )
        path = self.database_url[len(prefix):]
        if not path:
            raise ValueError("DATABASE_URL must include a SQLite database path.")
        return Path(path)


settings = Settings()
