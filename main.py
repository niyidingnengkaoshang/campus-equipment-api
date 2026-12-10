import sqlite3
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ConfigDict
from sqlalchemy import Index, and_, event, text, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Field, Session, SQLModel, col, create_engine, select


class EquipmentData(SQLModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    asset_code: str = Field(min_length=1, max_length=30, unique=True)
    name: str = Field(min_length=1, max_length=100)
    category: str = Field(min_length=1, max_length=40)


class Equipment(EquipmentData, table=True):
    id: int | None = Field(default=None, primary_key=True)


class EquipmentRead(EquipmentData):
    id: int


class EquipmentOverview(EquipmentRead):
    active_loan_id: int | None


class BorrowRequest(SQLModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    borrower: str = Field(min_length=1, max_length=80)


class Loan(BorrowRequest, table=True):
    # 只有未归还的记录占用器材，已归还的记录继续保留。
    __table_args__ = (
        Index(
            "uq_active_loan_equipment",
            "equipment_id",
            unique=True,
            sqlite_where=text("returned_at IS NULL"),
        ),
    )

    id: int | None = Field(default=None, primary_key=True)
    equipment_id: int = Field(foreign_key="equipment.id", index=True)
    borrowed_at: str
    returned_at: str | None = None


class LoanRead(BorrowRequest):
    id: int
    equipment_id: int
    borrowed_at: datetime
    returned_at: datetime | None


database_path = Path(__file__).with_name("equipment.sqlite3")
engine = create_engine(
    f"sqlite:///{database_path.as_posix()}",
    connect_args={"check_same_thread": False},
)


@event.listens_for(engine, "connect")
def enable_sqlite_foreign_keys(connection, _record):
    connection.execute("PRAGMA foreign_keys = ON").close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    SQLModel.metadata.create_all(engine)
    try:
        yield
    finally:
        engine.dispose()


def get_session():
    with Session(engine) as session:
        yield session


def insert_record(session: Session, record: SQLModel, duplicate_message: str) -> None:
    session.add(record)
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        error_code = getattr(error.orig, "sqlite_errorcode", None)
        if error_code != sqlite3.SQLITE_CONSTRAINT_UNIQUE:
            raise
        raise HTTPException(status.HTTP_409_CONFLICT, duplicate_message) from error

    session.refresh(record)


app = FastAPI(title="校园器材借还系统", lifespan=lifespan)
static_directory = Path(__file__).with_name("static")
app.mount("/static", StaticFiles(directory=static_directory), name="static")
DatabaseSession = Annotated[Session, Depends(get_session)]


@app.get("/", include_in_schema=False)
def home() -> FileResponse:
    return FileResponse(static_directory / "index.html")


@app.get("/equipment", response_model=list[EquipmentRead], summary="查看器材列表")
def list_equipment(session: DatabaseSession):
    return session.exec(select(Equipment).order_by(col(Equipment.asset_code))).all()


@app.get(
    "/equipment/overview",
    response_model=list[EquipmentOverview],
    summary="查看器材及借用状态",
)
def equipment_overview(session: DatabaseSession):
    active_loan = and_(Loan.equipment_id == Equipment.id, col(Loan.returned_at).is_(None))
    rows = session.exec(
        select(Equipment, col(Loan.id))
        .outerjoin(Loan, active_loan)
        .order_by(col(Equipment.asset_code))
    )
    return [
        EquipmentOverview.model_validate(item, update={"active_loan_id": loan_id})
        for item, loan_id in rows
    ]


@app.post(
    "/equipment",
    response_model=EquipmentRead,
    status_code=status.HTTP_201_CREATED,
    summary="新增器材",
    responses={409: {"description": "器材编号已存在"}},
)
def create_equipment(data: EquipmentData, session: DatabaseSession) -> Equipment:
    equipment = Equipment.model_validate(data)
    insert_record(session, equipment, "器材编号已存在")
    return equipment


@app.post(
    "/equipment/{equipment_id}/borrow",
    response_model=LoanRead,
    status_code=status.HTTP_201_CREATED,
    summary="借出器材",
    responses={404: {"description": "器材不存在"}, 409: {"description": "器材已借出"}},
)
def borrow_equipment(equipment_id: int, data: BorrowRequest, session: DatabaseSession) -> Loan:
    if session.get(Equipment, equipment_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "器材不存在")

    loan = Loan(
        equipment_id=equipment_id,
        borrower=data.borrower,
        borrowed_at=datetime.now(UTC).isoformat(timespec="seconds"),
    )
    insert_record(session, loan, "器材已借出")
    return loan


@app.post(
    "/loans/{loan_id}/return",
    response_model=LoanRead,
    summary="归还器材",
    responses={404: {"description": "借用记录不存在"}, 409: {"description": "器材已归还"}},
)
def return_equipment(loan_id: int, session: DatabaseSession) -> Loan:
    loan = session.get(Loan, loan_id)
    if loan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "借用记录不存在")

    result = session.exec(
        update(Loan)
        .where(col(Loan.id) == loan_id, col(Loan.returned_at).is_(None))
        .values(returned_at=datetime.now(UTC).isoformat(timespec="seconds"))
    )
    if result.rowcount == 0:
        raise HTTPException(status.HTTP_409_CONFLICT, "器材已归还")

    session.commit()
    session.refresh(loan)
    return loan


@app.get(
    "/equipment/{equipment_id}/loans",
    response_model=list[LoanRead],
    summary="查看这件器材的借还记录",
    responses={404: {"description": "器材不存在"}},
)
def list_equipment_loans(equipment_id: int, session: DatabaseSession):
    if session.get(Equipment, equipment_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "器材不存在")

    return session.exec(
        select(Loan).where(Loan.equipment_id == equipment_id).order_by(col(Loan.id).desc())
    ).all()
