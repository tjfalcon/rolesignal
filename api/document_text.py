"""Bounded extraction without loading the API or database stack."""

import io
import zipfile
from importlib import import_module
from xml.etree import ElementTree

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
