import os
from functools import cache

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Session
from sqlalchemy.pool import NullPool

load_dotenv()


class Base(DeclarativeBase):
    pass


def database_url():
    return os.environ["DATABASE_URL"]


def get_db():
    with Session(engine()) as session:
        yield session


@cache
def engine():
    url = make_url(database_url())
    connect_args = {"connect_timeout": 4, "prepare_threshold": None}
    if (url.host or "").endswith(".pooler.supabase.com") and url.port in (None, 5432, 6543):
        # Supabase handles transaction pooling. Release each client connection after use.
        return create_engine(url.set(port=6543), poolclass=NullPool, connect_args=connect_args)
    return create_engine(
        url, pool_pre_ping=True, connect_args=connect_args,
    )
