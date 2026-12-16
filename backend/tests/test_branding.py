import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.branding import SiteBranding
from app.routers.branding_router import Branding, branding, update_branding
from app.utils.admin_guard import needs_admin


def test_branding_is_public_but_only_admin_can_change_it():
    assert not needs_admin("GET", "/branding")
    assert needs_admin("PUT", "/admin/branding")
    with pytest.raises(ValidationError):
        Branding(emblem="unknown")


def test_emblem_persists_between_sessions():
    engine = create_engine("sqlite://")
    SiteBranding.__table__.create(engine)
    with Session(engine) as db:
        assert branding(db).emblem == "bars"
    for emblem in ("analysis", "portrait", "bars"):
        with Session(engine) as db:
            update_branding(Branding(emblem=emblem), db)
        with Session(engine) as db:
            assert branding(db).emblem == emblem
