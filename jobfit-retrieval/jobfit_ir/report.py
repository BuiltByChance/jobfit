"""Render aggregate metrics. No job text, rank IDs, employer names or URLs are embedded."""

import json
from pathlib import Path


def render(record: dict) -> str:
    payload = json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    # JSON is data, not executable code. Queries can contain arbitrary pasted text.
    payload = payload.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    template = Path(__file__).with_name("comparison.html").read_text(encoding="utf-8")
    return template.replace("<!--AGGREGATES-->", payload)
