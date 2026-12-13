"""Keep PDF parsing outside the API process. Exchange only bytes and extracted text."""

import json
import sys

from api.document_text import extract

if __name__ == "__main__":
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_CPU, (10, 12))
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2, 512 * 1024**2))
    print(json.dumps(extract(sys.stdin.buffer.read(), "pdf")))
