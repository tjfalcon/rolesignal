"""Transient document extraction for the loopback-only workspace."""

import asyncio
import subprocess
import sys

from fastapi import APIRouter, HTTPException, Request

from api.document_text import extract
from api.workspace import require_local

router = APIRouter()
MAX_BYTES = 2_000_000


@router.post("/v1/local/extract/{kind}")
async def read_document(request: Request, kind: str) -> list[dict[str, str]]:
    require_local(request)
    if kind not in {"txt", "pdf", "docx"}:
        raise HTTPException(415, "Choose a TXT, PDF or DOCX file.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Choose a file under 2 MB.")
        data.extend(chunk)
    try:
        if kind != "pdf":
            return extract(bytes(data), kind)
        return await asyncio.to_thread(pdf_worker, bytes(data))
    except subprocess.TimeoutExpired as error:
        raise HTTPException(408, "PDF processing timed out. Try a shorter file.") from error
    except subprocess.CalledProcessError as error:
        raise HTTPException(
            422, f"Could not read PDF (worker status {error.returncode}). Try text instead."
        ) from error
    except Exception as error:
        raise HTTPException(
            422, "Cannot read this file. Try a shorter text-based file or paste the text."
        ) from error


def pdf_worker(data: bytes) -> list[dict[str, str]]:
    from pydantic import TypeAdapter

    result = subprocess.run(
        [sys.executable, "-m", "api.pdf_worker"],
        input=data,
        capture_output=True,
        check=True,
        timeout=35,
    )
    return TypeAdapter(list[dict[str, str]]).validate_json(result.stdout)
