from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.branding import SiteBranding

router = APIRouter(tags=["branding"])


class Branding(BaseModel):
    emblem: Literal["bars", "portrait", "analysis"]


@router.get("/branding")
def branding(db: Session = Depends(get_db)) -> Branding:
    row = db.get(SiteBranding, 1)
    return Branding(emblem=row.emblem if row else "bars")


@router.put("/admin/branding")
def update_branding(value: Branding, db: Session = Depends(get_db)) -> Branding:
    db.merge(SiteBranding(id=1, emblem=value.emblem))
    db.commit()
    return value
