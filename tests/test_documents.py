import io
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from api.documents import MAX_BYTES, extract
from api.main import app


@pytest.fixture
def local(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("ROLESIGNAL_LOCAL_DRAFTS", "1")
    monkeypatch.delenv("VERCEL", raising=False)
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 1234))


def test_local_document_boundaries(local: TestClient) -> None:
    path = "/v1/local/extract/"
    assert TestClient(app).post(path + "txt", content=b"test").status_code == 403
    assert local.post(path + "exe", content=b"no").status_code == 415
    assert local.post(path + "txt", content=b"x" * (MAX_BYTES + 1)).status_code == 413
    for kind, data in [("txt", b" "), ("txt", b"x" * 30001), ("docx", b"bad"), ("txt", b"a\x00")]:
        assert local.post(path + kind, content=data).status_code == 422
    assert local.post(path + "txt", content=b"\nBuild apps").json() == [
        {"locator": "Line 2", "text": "Build apps"}
    ]


def test_docx_paragraph_provenance(local: TestClient) -> None:
    for unsafe in [False, True]:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as archive:
            archive.writestr(
                "word/document.xml",
                ("<!DOCTYPE w:document>" if unsafe else "")
                + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                "<w:body><w:p/><w:p><w:r><w:t>Build </w:t><w:t>apps</w:t></w:r></w:p>"
                "</w:body></w:document>",
            )
        response = local.post("/v1/local/extract/docx", content=out.getvalue())
        if unsafe:
            assert response.status_code == 422
        else:
            assert response.json() == [{"locator": "Paragraph 2", "text": "Build apps"}]


def test_pdf_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    reader = SimpleNamespace(
        is_encrypted=False, pages=[SimpleNamespace(extract_text=lambda: "A\nB")]
    )
    monkeypatch.setattr(
        "api.document_text.import_module",
        lambda name: SimpleNamespace(PdfReader=lambda *a, **kw: reader),
    )
    assert extract(b"pdf", "pdf")[1] == {"locator": "Page 1, line 2", "text": "B"}
    reader.is_encrypted = True
    with pytest.raises(ValueError):
        extract(b"pdf", "pdf")


def test_real_pdf_worker(local: TestClient) -> None:
    pytest.importorskip("pypdf")
    stream = b"BT /F1 12 Tf 72 720 Td (Build React applications) Tj ET"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    pdf = b"%PDF-1.4\n"
    table = b"xref\n0 6\n0000000000 65535 f \n"
    for index, obj in enumerate(objects, 1):
        table += b"%010d 00000 n \n" % len(pdf)
        pdf += b"%d 0 obj\n" % index + obj + b"\nendobj\n"
    pdf += table + b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % len(pdf)
    assert extract(pdf, "pdf")[0]["text"] == "Build React applications"
    for _ in range(3):
        response = local.post("/v1/local/extract/pdf", content=pdf)
        assert response.json() == [
            {"locator": "Page 1, line 1", "text": "Build React applications"}
        ]


def test_short_job_contract(local: TestClient) -> None:
    vague = local.post(
        "/v1/analyze", json={"job_text": "Seeking a thoughtful engineer. Details soon."}
    ).json()
    assert not vague["requirements"]
    assert vague["decision"]["signal"] == "insufficient_information"
    assert local.post("/v1/analyze", json={"job_text": "Build React applications."}).json()[
        "requirements"
    ]


def test_worker_protocol(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import runpy
    import sys

    import api.document_text

    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setitem(sys.modules, "pypdf", SimpleNamespace())
    monkeypatch.setitem(
        sys.modules,
        "resource",
        SimpleNamespace(RLIMIT_CPU=2, RLIMIT_AS=1, setrlimit=lambda *args: None),
    )
    monkeypatch.setattr(sys, "stdin", SimpleNamespace(buffer=io.BytesIO(b"example")))
    monkeypatch.setattr(
        api.document_text, "extract", lambda data, kind: [{"text": data.decode(), "kind": kind}]
    )
    runpy.run_module("api.pdf_worker", run_name="__main__")
    assert "example" in capsys.readouterr().out


def test_bad_pdf_is_retryable(local: TestClient) -> None:
    assert local.post("/v1/local/extract/pdf", content=b"invalid").status_code == 422


def test_worker_timeout_does_not_expose_document(
    local: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import subprocess

    def timeout(data: bytes) -> None:
        raise subprocess.TimeoutExpired("worker", 35, output=data)

    monkeypatch.setattr("api.documents.pdf_worker", timeout)
    response = local.post("/v1/local/extract/pdf", content=b"private content")
    assert response.status_code == 408
    assert "private content" not in response.text
