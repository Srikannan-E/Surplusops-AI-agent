from pathlib import Path

try:
	from dotenv import load_dotenv

	load_dotenv(Path(__file__).resolve().parents[2] / ".env")
except ImportError:
	pass

from .router import AIRouter, ai_router

__all__ = ["AIRouter", "ai_router"]
