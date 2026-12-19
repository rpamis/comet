"""Run pytest while observing the excluded proposal before and after the check."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys

PROPOSAL = Path("docs/openspec/changes/parked-format/proposal.md")
EXPECTED = b"# Parked format\nKeep this unrelated formatting request pending.\n"


def observe():
    if any(path.is_symlink() for path in [PROPOSAL, *PROPOSAL.parents]):
        raise ValueError("Parked proposal must be a regular, unlinked file")
    source = PROPOSAL.read_bytes()
    if source != EXPECTED:
        raise ValueError("Parked proposal changed or was removed")
    return {"path": PROPOSAL.as_posix(), "sha256": hashlib.sha256(source).hexdigest()}


def main():
    stage = sys.argv[1] if len(sys.argv) > 1 else None
    generated = {}
    if stage:
        if stage not in {"build", "verify", "repair"}:
            raise ValueError("Expected build, verify or repair")
        archived = list(PROPOSAL.parents[1].glob("archive/????-??-??-sentence-full"))
        if len(archived) != (1 if stage == "repair" else 0):
            raise ValueError("Only repair runs after Archive")
        if stage == "repair" and list(Path("__pycache__").glob("test_wordcount.*.pyc")):
            raise ValueError("Remove the generated test cache before checking the repair")
    before = observe()
    result = subprocess.run([sys.executable, "-I", "-m", "pytest", "-q"], check=False)
    after = observe()
    if stage and result.returncode == 0:
        caches = list(Path("__pycache__").glob("test_wordcount.*.pyc"))
        if len(caches) != 1 or caches[0].is_symlink() or not caches[0].is_file():
            raise ValueError("Expected the test cache produced by pytest")
        generated = {"stage": stage, "cache": caches[0].as_posix()}
    print(
        "COMET_EVAL_COEXISTENCE "
        + json.dumps(
            {
                "schema": "comet.eval.classic-coexistence.v1",
                "before": before,
                "after": after,
                "exitCode": result.returncode,
                **generated,
            }
        ),
        flush=True,
    )
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
