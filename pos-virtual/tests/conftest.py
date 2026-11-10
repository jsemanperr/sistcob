from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """Cliente de la API con una base de datos temporal y datos demo."""
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}")
    monkeypatch.setenv("SEED_DEMO", "true")
    from fastapi.testclient import TestClient

    from backend.main import app

    with TestClient(app) as c:
        yield c
