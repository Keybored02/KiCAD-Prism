"""Convert a STEP file the page already has, wherever it was opened from, for the 3D viewer."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.api._blocking import run_large_read
from app.core import errors
from app.core.security import AuthenticatedUser, require_viewer
from app.services.step_preview import MAX_STEP_BYTES, convert_step

router = APIRouter()


async def _body(request: Request) -> bytes:
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_STEP_BYTES:
            raise errors.BadRequest("STEP preview is limited to 32 MiB", status_code=413)
        chunks.append(chunk)
    return b"".join(chunks)


@router.post(
    "/step",
    response_class=Response,
    responses={200: {"content": {"model/gltf-binary": {}}, "description": "The model as GLB"}},
    summary="Convert a STEP file to GLB",
)
async def convert_step_file(request: Request, _user: AuthenticatedUser = Depends(require_viewer)) -> Response:
    """Send the STEP file as the body, compressed or not. Nothing is stored."""
    return Response(await run_large_read(convert_step, await _body(request)), media_type="model/gltf-binary")
