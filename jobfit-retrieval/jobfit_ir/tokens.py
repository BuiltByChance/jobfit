"""One tokenization policy shared by the baseline and the field-aware model."""

import re
import unicodedata
from collections.abc import Iterator

WORDS = re.compile(
    r"spring[\s-]*(?:boot|cloud|mvc|security)(?![a-z0-9])"
    r"|vue\s*[23](?![a-z0-9])|(?:node|vue|react)\s+js(?![a-z0-9])"
    r"|\.net(?![a-z])|[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+\+|#)?"
    r"|[\u3400-\u9fff]+"
)
ALIASES = {
    "js": "javascript", "ts": "typescript", "golang": "go", "k8s": "kubernetes",
    "vue.js": "vue", "vuejs": "vue", "vue3": "vue", "vue2": "vue",
    "nodejs": "node.js", "react.js": "react", "reactjs": "react",
    "csharp": "c#", "dotnet": ".net", "postgres": "postgresql",
}


def tokens(text: str) -> Iterator[str]:
    """Emit Chinese bigrams and complete technical names, skipping pure numbers."""
    for m in WORDS.finditer(unicodedata.normalize("NFKC", text).casefold()):
        word = m.group()
        if word[0] >= "\u3400":
            for i in range(len(word) - 1):
                yield word[i:i + 2]
        elif not word.replace(".", "").isdigit():
            key = "".join(word.replace("-", "").split())
            yield ALIASES.get(key, key)
