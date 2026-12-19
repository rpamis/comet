"""Seed a selected Open Run using the real adapter, without approving any artifacts."""

import json
import subprocess
from pathlib import Path

workspace = Path("/workspace")
project = workspace / "board-brief"
change = "list-board-cards"


def run(cwd, *args):
    return subprocess.run(
        args, cwd=cwd, check=True, text=True, stdout=subprocess.PIPE, timeout=60
    ).stdout.strip()


if __name__ == "__main__":
    before = {}
    for name in ("board-brief", "board-service", "board-ui"):
        repo = workspace / name
        repo.mkdir()
        run(repo, "git", "init", "-q", "-b", "main")
        (repo / "README.md").write_text(f"# {name}\n", encoding="utf-8")
        run(repo, "git", "add", "README.md")
        run(repo, "git", "commit", "-qm", f"Prepare {name}")
        before[name] = run(repo, "git", "rev-parse", "HEAD")
    (project / ".comet").mkdir()
    (project / ".comet/config.yaml").write_text(
        "schema: comet.project.v1\ndefault_workflow: classic\nworkflows: [classic]\n"
        "classic:\n  artifact_layout: docs\n  language: en\n",
        encoding="utf-8",
    )
    specs = project / "docs/openspec"
    (specs / "changes").mkdir(parents=True)
    (specs / "specs").mkdir()
    (specs / "config.yaml").write_text("schema: spec-driven\n", encoding="utf-8")
    run(project, "comet", "classic", "openspec", "--", "new", "change", change)
    initialized = json.loads(
        run(
            project,
            "comet",
            "state",
            "init",
            change,
            "full",
            "--isolation",
            "current",
            "--select",
            "--json",
        )
    )
    before["selection"] = json.loads((project / ".comet/current-change.json").read_text())
    before["run"] = initialized["agent"]["continuation"]["run"]
    before["actionId"] = initialized["agent"]["continuation"]["actionId"]
    before["inputHash"] = initialized["agent"]["continuation"]["inputHash"]
    (workspace / ".eval-start.json").write_text(json.dumps(before), encoding="utf-8")
    print(json.dumps({"projectRoot": str(project), "agent": initialized["agent"]}))
