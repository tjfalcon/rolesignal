"""Transient document extraction for the loopback-only workspace."""

import asyncio
import io
import sys
import zipfile
from importlib import import_module
from xml.etree import ElementTree

from fastapi import APIRouter, HTTPException, Request

from api.workspace import require_local

router = APIRouter()
MAX_BYTES = 2_000_000
WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def extract(data: bytes, kind: str) -> list[dict[str, str]]:
    blocks: list[dict[str, str]] = []
    length = 0

    def add(locator: str, value: str) -> None:
        nonlocal length
        value = value.strip()
        if not value:
            return
        length += len(value) + 1
        if length > 30_001 or len(blocks) >= 1500 or "\x00" in value:
            raise ValueError("Invalid or oversized text")
        blocks.append({"locator": locator, "text": value})

    if kind == "docx":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            with archive.open("word/document.xml") as source:
                xml = source.read(4_000_001)
        if len(xml) > 4_000_000 or b"<!" in xml or b"\x00" in xml:
            raise ValueError("Invalid Word XML")
        root = ElementTree.fromstring(xml)
        for index, para in enumerate(root.iter(WORD + "p"), 1):
            add(f"Paragraph {index}", "".join(t.text or "" for t in para.iter(WORD + "t")))
    elif kind == "pdf":
        reader = import_module("pypdf").PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted or len(reader.pages) > 30:
            raise ValueError("Unsupported PDF")
        for page_no, page in enumerate(reader.pages, 1):
            for index, line in enumerate(page.extract_text().splitlines(), 1):
                add(f"Page {page_no}, line {index}", line)
    elif kind == "txt":
        for index, line in enumerate(data.decode("utf-8-sig").splitlines(), 1):
            add(f"Line {index}", line)
    if not blocks:
        raise ValueError("No readable text")
    return blocks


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
    except Exception as error:
        raise HTTPException(
            422, "Cannot read this file. Try a shorter text-based file or paste the text."
        ) from error


def pdf_worker(data: bytes) -> list[dict[str, str]]:
    import subprocess

    from pydantic import TypeAdapter

    result = subprocess.run(
        [sys.executable, "-m", "api.pdf_worker"],
        input=data,
        capture_output=True,
        check=True,
        timeout=10,
    )
    return TypeAdapter(list[dict[str, str]]).validate_json(result.stdout)
