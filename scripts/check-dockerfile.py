"""Fails if a workspace package's manifest is not copied in the Dockerfile.

The image installs dependencies from the manifests it copies; a package left out gets no
dependencies and fails only when its container starts (this happened with packages/crypto).
"""
import pathlib
import sys

root = pathlib.Path(__file__).resolve().parent.parent
dockerfile = (root / "Dockerfile").read_text()
missing = [
    str(m.relative_to(root))
    for pattern in ("packages/*/package.json", "apps/*/package.json", "services/*/package.json")
    for m in sorted(root.glob(pattern))
    if f"COPY {m.relative_to(root)} " not in dockerfile
]
if missing:
    sys.exit("Dockerfile does not copy: " + ", ".join(missing))
print("Dockerfile copies every workspace manifest")
