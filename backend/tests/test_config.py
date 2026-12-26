import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import ValidationError

from app.config import Settings


class SettingsTests(unittest.TestCase):
    def test_sqlite_path_defaults_under_configured_data_directory(self):
        with TemporaryDirectory() as directory:
            config = Settings(data_dir=Path(directory), _env_file=None)
            self.assertEqual(config.sqlite_path, Path(directory) / "surplusops.sqlite3")

    def test_sqlite_database_url_overrides_data_directory(self):
        config = Settings(
            data_dir=Path("/unused"),
            database_url="sqlite:////data/surplusops.sqlite3",
            _env_file=None,
        )
        self.assertEqual(config.sqlite_path, Path("/data/surplusops.sqlite3"))

    def test_public_base_url_must_be_an_origin(self):
        with self.assertRaises(ValidationError):
            Settings(public_base_url="https://example.com/path", _env_file=None)

    def test_production_requires_demo_admin_token(self):
        with self.assertRaises(ValidationError):
            Settings(environment="production", _env_file=None)


if __name__ == "__main__":
    unittest.main()
