"""Keep PDF parsing outside the API process. Exchange only bytes and extracted text."""

import json
import sys
import time
from importlib import import_module

from api.document_text import extract

if __name__ == "__main__":
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2, 512 * 1024**2))
        # RLIMIT_CPU counts the lifetime of this process. Charge input parsing
        # separately from importing the parser, still bounded by the parent timeout.
        import_module("pypdf")
        used = int(time.process_time()) + 1
        resource.setrlimit(resource.RLIMIT_CPU, (used + 10, used + 12))
    print(json.dumps(extract(sys.stdin.buffer.read(), "pdf")))
