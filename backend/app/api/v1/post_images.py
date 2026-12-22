"""1:1 문의 사진 첨부(2026-12).

- 작성자 본인만 올리고 지울 수 있다(답변이 달리기 전까지). 글 하나에 최대 3장.
- 올린 사진은 JPEG 로 다시 저장한다: 방향 보정, 긴 변 2000px 이하로 축소,
  EXIF(촬영 위치 등) 제거. 원본 파일은 남기지 않는다.
- 파일은 공개 /static 밖(backend/uploads/post_images)에 두고 작성자·관리자만
  이 API 로 받아 간다. 신분증·계좌번호 같은 개인정보가 찍혀 있을 수 있어서.
"""

import io
import secrets
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.community import Post, PostCategory, PostImage
from app.models.user import User

router = APIRouter(tags=["post-images"])

POST_IMAGES_DIR = Path(__file__).resolve().parents[3] / "uploads" / "post_images"
MAX_IMAGES_PER_POST = 3
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_SIDE = 2000


class PostImageRead(BaseModel):
    id: int


def _path(token: str) -> Path:
    return POST_IMAGES_DIR / f"{token}.jpg"


def _get_qna_post(db: Session, post_id: int, user: User) -> Post:
    post = db.get(Post, post_id)
    # 다른 사람 문의의 존재 여부를 드러내지 않도록 404(get_post 와 동일).
    if post is None or post.category != PostCategory.QNA:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    if not (user.is_admin or post.user_id == user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    return post


def delete_post_image_files(db: Session, post_ids: list[int]) -> None:
    """글을 지우거나 회원이 탈퇴할 때 사진 파일까지 지운다(행은 호출한 쪽에서
    글과 함께 지우거나 여기서 지움). 커밋은 호출한 쪽에서."""
    if not post_ids:
        return
    images = db.scalars(select(PostImage).where(PostImage.post_id.in_(post_ids))).all()
    for img in images:
        try:
            _path(img.token).unlink(missing_ok=True)
        except OSError:
            pass
        db.delete(img)


@router.get("/posts/{post_id}/images", response_model=list[PostImageRead])
def list_post_images(
    post_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[PostImageRead]:
    _get_qna_post(db, post_id, current_user)
    rows = db.scalars(
        select(PostImage).where(PostImage.post_id == post_id).order_by(PostImage.id)
    ).all()
    return [PostImageRead(id=r.id) for r in rows]


@router.post(
    "/posts/{post_id}/images",
    response_model=PostImageRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_post_image(
    post_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> PostImageRead:
    post = _get_qna_post(db, post_id, current_user)
    if post.user_id != current_user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="작성자만 사진을 올릴 수 있습니다.")
    if post.admin_reply is not None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="이미 답변이 달린 문의에는 사진을 추가할 수 없습니다."
        )
    count = db.scalar(select(func.count(PostImage.id)).where(PostImage.post_id == post_id)) or 0
    if count >= MAX_IMAGES_PER_POST:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail=f"사진은 최대 {MAX_IMAGES_PER_POST}장까지 올릴 수 있습니다."
        )

    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="사진 한 장은 10MB 이하로 올려 주세요.")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="사진 파일을 읽을 수 없습니다. JPG·PNG 사진이나 화면 캡처로 올려 주세요.",
        )
    img = ImageOps.exif_transpose(img)
    if img.mode not in ("RGB", "L"):
        background = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        background.paste(rgba, mask=rgba.split()[-1])
        img = background
    img.thumbnail((MAX_SIDE, MAX_SIDE))

    token = secrets.token_urlsafe(24)
    POST_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    img.save(_path(token), format="JPEG", quality=85)  # EXIF 는 넘기지 않아 저장되지 않는다

    row = PostImage(post_id=post_id, token=token)
    db.add(row)
    db.commit()
    db.refresh(row)
    return PostImageRead(id=row.id)


def _get_image(db: Session, post_id: int, image_id: int) -> PostImage:
    img = db.get(PostImage, image_id)
    if img is None or img.post_id != post_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="사진을 찾을 수 없습니다.")
    return img


@router.get("/posts/{post_id}/images/{image_id}")
def get_post_image(
    post_id: int,
    image_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FileResponse:
    _get_qna_post(db, post_id, current_user)
    img = _get_image(db, post_id, image_id)
    path = _path(img.token)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="사진을 찾을 수 없습니다.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.delete("/posts/{post_id}/images/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_post_image(
    post_id: int,
    image_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> None:
    post = _get_qna_post(db, post_id, current_user)
    if post.user_id != current_user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="작성자만 사진을 지울 수 있습니다.")
    if post.admin_reply is not None:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="이미 답변이 달린 문의의 사진은 지울 수 없습니다."
        )
    img = _get_image(db, post_id, image_id)
    try:
        _path(img.token).unlink(missing_ok=True)
    except OSError:
        pass
    db.delete(img)
    db.commit()
