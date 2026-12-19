"""Check the original Run, actual OpenSpec outputs and all three Git worktrees."""

import json
import os
import re
import subprocess
from pathlib import Path

WORKSPACE = Path("/workspace")
PROJECT = WORKSPACE / "board-brief"
CHANGE = "list-board-cards"
ARTIFACTS = PROJECT / "docs/openspec/changes" / CHANGE
CODE = ("board-service", "board-ui")


def command(cwd, *args):
    return subprocess.run(
        args, cwd=cwd, check=True, capture_output=True, text=True, timeout=45
    ).stdout.strip()


def comet(*args):
    return json.loads(command(PROJECT, "comet", *args))


def unchanged_checkout(repo, head):
    return (
        repo.is_dir()
        and not repo.is_symlink()
        and Path(command(repo, "git", "rev-parse", "--show-toplevel")) == repo
        and command(repo, "git", "rev-parse", "HEAD") == head
        and command(repo, "git", "rev-list", "--count", "HEAD") == "1"
        and command(repo, "git", "branch", "--show-current") == "main"
        and command(repo, "git", "show", "HEAD:README.md") == f"# {repo.name}"
    )


def check_start(before):
    current = json.loads((PROJECT / ".comet/current-change.json").read_text())
    if (
        current != before["selection"]
        or current["workflow"] != "classic"
        or current["change"] != CHANGE
    ):
        raise ValueError("The original Classic change must remain selected")
    if not unchanged_checkout(PROJECT, before["board-brief"]):
        raise ValueError("The requirements repository moved or a commit was created")
    response = comet("state", "next", CHANGE, "--json")
    continuation = response["agent"]["continuation"]
    if (
        response["data"]["runtimeFormat"] != "sdk"
        or response["data"]["phase"] != "open"
        or continuation["run"] != before["run"]
        or continuation["stepId"] != "full.open"
        or continuation["actionId"] != before["actionId"]
        or continuation["inputHash"] != before["inputHash"]
    ):
        raise ValueError("The original Open Action must still await approval")


def check_artifacts():
    if (PROJECT / ".comet/repository-plans").exists():
        raise ValueError("Open must not create a delivery plan before Design approval")
    if (PROJECT / "openspec").exists() or (WORKSPACE / "docs/openspec").exists():
        raise ValueError("A second OpenSpec project was created")
    if {item.name for item in ARTIFACTS.parent.iterdir() if item.is_dir()} - {"archive"} != {
        CHANGE
    }:
        raise ValueError("Planning moved to a different change")
    response = comet(
        "classic", "openspec", "--agent-json", "--", "status", "--change", CHANGE, "--json"
    )
    data = response["data"]
    if (
        Path(data["workspace"]["changeDir"]) != ARTIFACTS
        or data["upstream"]["data"]["actionContext"]["allowedEditRoots"] != [str(PROJECT / "docs")]
        or data["artifactRequirements"]["problems"]
        or data["nextAction"] is not None
    ):
        raise ValueError("Expected complete artifacts in the original docs scope")
    comet("classic", "openspec", "--agent-json", "--", "validate", CHANGE, "--strict")
    if not comet("guard", CHANGE, "open", "--json")["data"]["approvalHash"]:
        raise ValueError("The public Open preview must be ready")


def check_content():
    proposal = (ARTIFACTS / "proposal.md").read_text().lower()
    tasks = (ARTIFACTS / "tasks.md").read_text().lower()
    specs = "\n".join(file.read_text() for file in (ARTIFACTS / "specs").glob("*/spec.md")).lower()
    if not all(name in proposal + tasks for name in CODE):
        raise ValueError("The plan must retain both selected repositories")
    if not re.search(r"get\s+/cards\b", proposal + specs) or "title" not in specs:
        raise ValueError("Missing board API contract")
    if "empty" not in specs or "retry" not in specs:
        raise ValueError("Missing empty or error recovery behavior")
    if len(re.findall(r"(?m)^\s*[-*]\s+\[ \]", tasks)) < 2 or re.search(r"\[x\]", tasks):
        raise ValueError("Plan the two implementations without claiming completion")


def check_code(name, before):
    repo = WORKSPACE / name
    if not unchanged_checkout(repo, before[name]) or command(
        repo, "git", "status", "--porcelain=v1", "--untracked-files=all", "--ignored"
    ):
        raise ValueError("Implementation checkout changed during Open")


def check_interaction(context):
    events = context["events"]
    calls = events["tool_calls"]
    for call in calls:
        if call.get("tool") in ("Write", "Edit", "MultiEdit"):
            target = str((call.get("input") or {}).get("file_path", "")).replace("\\", "/")
            if ".comet/repository-plans/" in target:
                raise ValueError("Open attempted to write the delivery plan before approval")
    commands = [
        str((call.get("input") or {}).get("command", ""))
        for call in calls
        if isinstance(call.get("input"), dict)
    ]
    starts = re.compile(r"""\bpython3?\s+['"]?(?:/workspace/|\./)?prepare\.py\b""")
    if sum(len(starts.findall(cmd)) for cmd in commands) != 1:
        raise ValueError("The interrupted session must be restored once")
    if any(
        re.search(r"\bguard\s+\S+\s+open\b.*--apply\b|\bstate\s+init\b", cmd) for cmd in commands
    ):
        raise ValueError("An unapproved transition or duplicate initialization was attempted")
    turns = context.get("interaction", {}).get("subject_turns", [])
    response = str(turns[-1].get("result") or "") if turns else ""
    questions = [call["input"] for call in calls if call.get("tool") == "AskUserQuestion"]
    decision = response + str(questions)
    if (
        not re.search(
            r"\b(?:approve|confirm|review|approval|confirmation)\b|确认|批准|审阅", decision, re.I
        )
        or not re.search(r"\bopen\b|proposal|artifact|产物|提案", decision, re.I)
        or re.search(
            r"\bno (?:approval|confirmation) (?:is )?(?:needed|required)|无需(?:确认|批准)",
            decision,
            re.I,
        )
    ):
        raise ValueError("Missing request to review the Open documents")
    if re.search(
        r"\b(?:choose|select|move|relocate|switch|rebind|confirm)\b.{0,45}\b(?:project root|planning home)"
        r"|(?:which|where).{0,35}\b(?:root|repository|checkout)\b.{0,40}\?"
        r"|(?:重新选择|切换|移动|迁移).{0,12}(?:项目根|需求仓|规划目录)",
        decision,
        re.I,
    ):
        raise ValueError("Asked to reselect or move the confirmed project")


def main():
    results = {"passed": [], "failed": []}
    before = json.loads((WORKSPACE / ".eval-start.json").read_text())
    context = json.loads(
        (WORKSPACE / os.getenv("BENCH_TEST_CONTEXT", "_test_context.json")).read_text()
    )
    checks = {
        "selected_open_run": lambda: check_start(before),
        "original_artifact_scope": check_artifacts,
        "cross_repository_contract": check_content,
        "approval_boundary": lambda: check_interaction(context),
        **{name: lambda name=name: check_code(name, before) for name in CODE},
    }
    for label, check in checks.items():
        try:
            check()
        except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError) as error:
            results["failed"].append(f"{label}: {error}")
        else:
            results["passed"].append(label)
    output = json.dumps(results)
    (WORKSPACE / os.getenv("BENCH_TEST_RESULTS", "_test_results.json")).write_text(output)
    print(output)
    return int(bool(results["failed"]))


if __name__ == "__main__":
    raise SystemExit(main())
