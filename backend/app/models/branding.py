from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class SiteBranding(Base):
    __tablename__ = "site_branding"

    id: Mapped[int] = mapped_column(primary_key=True)
    emblem: Mapped[str]
