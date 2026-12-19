"""Unit tests for eval scaffold utilities."""

import importlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path

import dotenv
import pytest

from scaffold.python import utils
from scaffold.python.skill_parser import load_skill_content, parse_skill_md
from scaffold.python.tasks import load_task


# The unchanged three-turn driver also takes about 16 s under Git Bash here;
# this bounds fixture cleanup, not a product performance assertion.
AGENT_FIXTURE_TIMEOUT = 30 if os.name == "nt" else 10


@pytest.mark.parametrize("available", [True, False])
def test_goal_uses_native_command_without_comet_completion_or_nudges(tmp_path, available):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake = fake_bin / "claude"
    fake.write_text(
        "#!/usr/bin/env bash\npython3 - \"$@\" <<'PY'\n"
        "import json,sys\nfrom pathlib import Path\n"
        "Path('goal-args.json').write_text(json.dumps(sys.argv[1:]))\n"
        f"print(json.dumps({{'type':'system','subtype':'init','slash_commands':{['goal'] if available else []!r},'session_id':'goal-fixture'}}))\n"
        "print(json.dumps({'type':'result','result':'Task finished.','session_id':'goal-fixture'}))\nPY\n",
        encoding="utf-8",
        newline="\n",
    )
    fake.chmod(0o755)
    prompt = tmp_path / "original.txt"
    prompt.write_text("Original task. " * 1000)
    # Native 的探针会拒绝此状态；Goal 不应调用它。
    (tmp_path / ".dataset-task.json").write_text("{}")
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "@" + utils._to_bash_path(prompt),
            "--goal",
            "--max-turns",
            "2",
        ],
        cwd=tmp_path,
        env={**_isolated_fake_agent_env(fake_bin, "claude"), "MSYS2_ARG_CONV_EXCL": "/goal "},
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == (0 if available else 2), result.stderr
    args = json.loads((tmp_path / "goal-args.json").read_text())
    assert args[0] == "-p" and args[1].startswith("/goal ")
    assert "original.txt" in args[1] and len(args[1]) < 4000
    settings = json.loads(args[args.index("--settings") + 1])
    assert settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"] == (
        "python3 -I /opt/python/dataset_integrity.py --hook"
    )
    assert "nudging to continue" not in result.stderr
    assert "workflow completion detected" not in result.stderr


def _isolated_fake_agent_env(fake_bin: Path, agent: str) -> dict[str, str]:
    """Use only fixtures and Bash system tools, with no host Agent/auth fallback."""
    env = {
        key: value
        for key, value in os.environ.items()
        if key.upper() in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP"}
    }
    env["PATH"] = f"{utils._to_bash_path(fake_bin)}:/usr/bin:/bin"
    env["HOME"] = utils._to_bash_path(fake_bin.parent / "home")
    env["CODEX_HOME"] = f"{env['HOME']}/.codex"
    (fake_bin.parent / "home").mkdir(exist_ok=True)
    python_shim = fake_bin / "python3"
    python_shim.write_text(
        "#!/usr/bin/env bash\nexec "
        + shlex.quote(utils._to_bash_path(Path(sys.executable)))
        + ' "$@"\n',
        encoding="utf-8",
        newline="\n",
    )
    python_shim.chmod(0o755)
    # A wrong Agent name must fail closed even if /usr/bin later gains a CLI.
    for executable in ("claude", "codex", "qodercli", "codebuddy"):
        target = fake_bin / executable
        if not target.exists():
            target.write_text("#!/usr/bin/env bash\nexit 125\n", encoding="utf-8", newline="\n")
            target.chmod(0o755)
    resolved = subprocess.run(
        [utils.BASH_EXEC, "-c", 'command -v "$1"', "--", agent],
        env=env,
        capture_output=True,
        text=True,
        check=True,
        timeout=5,
    )
    assert resolved.stdout.strip() == utils._to_bash_path(fake_bin / agent)
    return env


def test_import_does_not_read_dotenv(monkeypatch):
    calls = []
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *args, **kwargs: calls.append((args, kwargs)))

    importlib.reload(utils)

    assert calls == []
    utils.load_eval_environment()
    assert len(calls) == 3
    monkeypatch.undo()
    importlib.reload(utils)


def test_load_eval_environment_prefers_user_file_but_preserves_process_values(
    tmp_path, monkeypatch
):
    package = tmp_path / "package"
    suite = tmp_path / "suite"
    user = tmp_path / ".comet" / "eval"
    package.mkdir()
    suite.mkdir()
    user.mkdir(parents=True)
    (package / ".env").write_text(
        "BENCH_MODEL=package\nBENCH_BASE_URL=https://package.example\n",
        encoding="utf-8",
    )
    (suite / ".env").write_text(
        "BENCH_MODEL=suite\nBENCH_BASE_URL=https://suite.example\n",
        encoding="utf-8",
    )
    (user / ".env").write_text(
        "BENCH_MODEL=user\nBENCH_BASE_URL=https://user.example\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(utils, "EVAL_ROOT", package)
    monkeypatch.setattr(utils, "get_suite_root", lambda: suite)
    monkeypatch.setattr(utils.Path, "home", staticmethod(lambda: tmp_path))
    # 此案例只读取临时目录中的模拟配置，显式启用 dotenv 以验证优先级。
    monkeypatch.delenv("PYTHON_DOTENV_DISABLED", raising=False)
    monkeypatch.setenv("BENCH_MODEL", "process")
    monkeypatch.delenv("BENCH_BASE_URL", raising=False)

    utils.load_eval_environment()

    assert os.environ["BENCH_MODEL"] == "process"
    assert os.environ["BENCH_BASE_URL"] == "https://user.example"


def test_execution_validator_converts_structured_checks(monkeypatch, tmp_path: Path):
    def fake_run_eval_in_docker(*_args, **_kwargs):
        return {
            "checks": [
                {"check": "openspec_artifacts", "status": "passed", "message": "found"},
                {"check": "median_fix", "status": "passed", "message": "all tests pass"},
                {"check": "tests_written", "status": "failed", "message": "missing assertions"},
            ]
        }

    monkeypatch.setattr(utils, "run_eval_in_docker", fake_run_eval_in_docker)

    validator = utils.make_execution_validator(
        validation_dir=tmp_path,
        test_scripts="test_task.py",
        target_artifacts=[],
    )

    passed, failed = validator(tmp_path, {"run_id": "abc"})

    assert passed == [
        "openspec_artifacts: found",
        "median_fix: all tests pass",
    ]
    assert failed == ["tests_written: missing assertions"]


@pytest.mark.parametrize("language", ["python", "node"])
@pytest.mark.parametrize("outcome", ["pass", "error", "timeout"])
def test_docker_validator_uses_the_actual_execution_result(
    monkeypatch, tmp_path, language, outcome
):
    calls = []

    def run_shell(*args, **kwargs):
        calls.append((args, kwargs))
        if args[1] == "check":
            raise subprocess.TimeoutExpired(args, 10)
        if outcome == "timeout":
            raise subprocess.TimeoutExpired(args, kwargs["timeout"])
        if outcome == "error":
            return subprocess.CompletedProcess(args, 125, "", "container unavailable")
        return subprocess.CompletedProcess(args, 0, '{"passed":["feature"]}', "")

    monkeypatch.setattr(utils, "run_shell", run_shell)
    if language == "python":
        run, script = utils.run_python_in_docker, "validation/check.py"
    else:
        run, script = utils.run_node_in_docker, "validation/check.js"
    result = run(tmp_path, script, timeout=120)
    assert (
        result
        == {
            "pass": (True, '{"passed":["feature"]}'),
            "error": (False, "container unavailable"),
            "timeout": (False, "Timeout (120s)"),
        }[outcome]
    )
    assert calls == [
        (("docker.sh", f"run-{language}", str(tmp_path), script), {"timeout": 120, "check": False})
    ]


def test_docker_script_failure_preserves_stderr(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    monkeypatch.setattr(
        utils,
        "run_shell",
        lambda *_args, **_kwargs: subprocess.CompletedProcess(
            args=["docker.sh"],
            returncode=1,
            stdout="",
            stderr="validator import failed",
        ),
    )

    success, output = utils.run_python_in_docker(tmp_path, "validation/check.py")

    assert success is False
    assert "validator import failed" in output


def test_run_command_in_docker_passes_timeout_and_shell_command(monkeypatch, tmp_path: Path):
    captured = {}

    def fake_run_shell(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return subprocess.CompletedProcess(args=args, returncode=0, stdout="ok", stderr="")

    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    monkeypatch.setattr(utils, "run_shell", fake_run_shell)

    result = utils.run_command_in_docker(tmp_path, "pnpm test", timeout=45)

    assert result.returncode == 0
    assert captured["args"] == (
        "docker.sh",
        "run-command",
        str(tmp_path),
        "--timeout",
        "45",
        "--",
        "pnpm test",
    )
    assert captured["kwargs"]["timeout"] == 75


def test_run_shell_decodes_subprocess_output_as_utf8(monkeypatch):
    captured = {}

    def fake_run(cmd, **kwargs):
        captured["cmd"] = cmd
        captured["kwargs"] = kwargs

    monkeypatch.setattr(utils.subprocess, "run", fake_run)

    utils.run_shell("docker.sh", "check", check=False)

    assert captured["kwargs"]["encoding"] == "utf-8"
    assert captured["kwargs"]["errors"] == "replace"


def test_wsl_bash_preserves_eval_project_and_experiment_ownership(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(utils, "BASH_EXEC", r"C:\Windows\System32\bash.exe")
    scope = "a" * 64
    env = utils._bash_env({"COMET_EVAL_PROJECT_ID": scope, "COMET_EVAL_EXPERIMENT_ID": "owned-run"})
    assert env["COMET_EVAL_PROJECT_ID"] == scope
    assert "COMET_EVAL_PROJECT_ID" in env["WSLENV"].split(":")
    assert "COMET_EVAL_EXPERIMENT_ID" in env["WSLENV"].split(":")


def test_run_shell_file_capture_keeps_stdout_and_stderr(monkeypatch, tmp_path: Path):
    shell_dir = tmp_path / "shell"
    shell_dir.mkdir()
    (shell_dir / "docker.sh").write_text(
        "#!/usr/bin/env bash\nprintf 'output\\n'\nprintf 'warning\\n' >&2\nexit 7\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(utils, "SHELL_DIR", shell_dir)

    result = utils.run_shell("docker.sh", "check", check=False, capture_to_file=True)

    assert result.returncode == 7
    assert result.stdout == "output\n"
    assert result.stderr == "warning\n"


def test_build_timeout_terminates_descendants_without_waiting_for_their_pipes(
    tmp_path, monkeypatch
):
    import time

    shell = tmp_path / "shell"
    shell.mkdir()
    child = tmp_path / "child.py"
    pid_file = tmp_path / "child.pid"
    child.write_text(
        f"import os, time\nfrom pathlib import Path\nPath({str(pid_file)!r}).write_text(str(os.getpid()))\n"
        "print('child started', flush=True)\ntime.sleep(20)\n",
        encoding="utf-8",
    )
    (shell / "build.sh").write_text(
        f'"{utils._to_bash_path(sys.executable)}" "{utils._to_bash_path(child)}" &\nwait\n',
        encoding="utf-8",
    )
    monkeypatch.setattr(utils, "SHELL_DIR", shell)
    started = time.monotonic()
    unrelated = subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(20)"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        with pytest.raises(subprocess.TimeoutExpired) as error:
            utils.run_shell("build.sh", timeout=1, terminate_process_tree=True)
        assert unrelated.poll() is None
    finally:
        unrelated.terminate()
        unrelated.wait(timeout=5)
    assert time.monotonic() - started < 6
    assert "child started" in error.value.output
    if os.name == "nt":
        import ctypes

        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid_file.read_text()))
        if handle:
            try:
                status = ctypes.c_ulong()
                assert ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(status))
                assert status.value != 259  # STILL_ACTIVE
            finally:
                ctypes.windll.kernel32.CloseHandle(handle)
    (shell / "build.sh").write_text("printf 'success'\nexit 7\n", encoding="utf-8")
    result = utils.run_shell("build.sh", timeout=5, check=False, terminate_process_tree=True)
    assert result.returncode == 7 and result.stdout == "success"


def test_build_timeout_reports_unconfirmed_process_tree_cleanup(monkeypatch):
    from types import SimpleNamespace

    class Process:
        pid = 1234
        calls = 0

        def communicate(self, timeout=None):
            self.calls += 1
            if self.calls == 1:
                raise subprocess.TimeoutExpired("build", 1)
            return "build output", ""

    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(utils.subprocess, "CREATE_NEW_PROCESS_GROUP", 512, raising=False)
    monkeypatch.setattr(utils.subprocess, "CREATE_NO_WINDOW", 0x08000000, raising=False)
    monkeypatch.setattr(utils.subprocess, "Popen", lambda *_args, **_kwargs: Process())
    monkeypatch.setattr(
        utils.subprocess, "run", lambda *_args, **_kwargs: SimpleNamespace(returncode=1)
    )
    with pytest.raises(RuntimeError, match="无法确认"):
        utils.run_shell("build.sh", timeout=1, terminate_process_tree=True)


def test_to_bash_path_uses_msys_drive_prefix_for_git_bash(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(utils, "BASH_EXEC", r"C:\Program Files\Git\bin\bash.exe")

    assert utils._to_bash_path(r"D:\Project\Comet\eval") == "/d/Project/Comet/eval"


def test_resolve_bash_prefers_git_bash_when_path_bash_is_wsl(monkeypatch):
    monkeypatch.delenv("GIT_BASH", raising=False)
    monkeypatch.setattr(
        utils.shutil,
        "which",
        lambda name: {"bash": r"C:\Windows\System32\bash.exe", "git": r"D:\Git\cmd\git.exe"}.get(
            name
        ),
    )
    monkeypatch.setattr(
        utils.os.path,
        "isfile",
        lambda path: str(path).replace("/", "\\").lower() == r"d:\git\bin\bash.exe",
    )

    assert utils._resolve_bash(os_name="nt") == r"D:\Git\bin\bash.exe"


def test_to_bash_path_uses_wsl_mount_prefix_for_windowsapps_bash(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )

    assert utils._to_bash_path(r"D:\Project\Comet\eval") == "/mnt/d/Project/Comet/eval"


def test_skill_parser_reads_skill_markdown_as_utf8(tmp_path: Path):
    skill_md = tmp_path / "SKILL.md"
    skill_md.write_text(
        "---\nname: utf8-skill\ndescription: Bob’s test\n---\n\n<overview>\n中文内容\n</overview>\n",
        encoding="utf-8",
    )

    sections = parse_skill_md(skill_md)

    assert "Bob’s test" in load_skill_content(skill_md)
    assert "中文内容" in sections["overview"]


def test_bash_env_bridges_eval_keys_to_wsl(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )
    monkeypatch.setenv("WSLENV", "EXISTING")
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "token")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://example.test")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    env = utils._bash_env()

    names = env["WSLENV"].split(":")
    assert names[:1] == ["EXISTING"]
    assert "ANTHROPIC_AUTH_TOKEN" in names
    assert "ANTHROPIC_BASE_URL" in names
    assert "ANTHROPIC_API_KEY" not in names


def test_bash_env_bridges_selectable_agent_credentials_to_wsl(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )
    monkeypatch.setenv("WSLENV", "")
    monkeypatch.setenv("QODER_PERSONAL_ACCESS_TOKEN", "qoder-token")

    env = utils._bash_env()

    assert "QODER_PERSONAL_ACCESS_TOKEN" in env["WSLENV"].split(":")


def test_bash_env_bridges_codebuddy_credentials_and_model_to_wsl(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )
    monkeypatch.setenv("WSLENV", "")
    monkeypatch.setenv("CODEBUDDY_API_KEY", "codebuddy-key")
    monkeypatch.setenv("CODEBUDDY_MODEL", "codebuddy-model")
    monkeypatch.setenv("CODEBUDDY_SMALL_FAST_MODEL", "codebuddy-fast-model")
    monkeypatch.setenv("CODEBUDDY_BIG_SLOW_MODEL", "codebuddy-reasoning-model")
    monkeypatch.setenv("CODEBUDDY_CODE_SUBAGENT_MODEL", "codebuddy-subagent-model")

    env = utils._bash_env()

    assert "CODEBUDDY_API_KEY" in env["WSLENV"].split(":")
    assert "CODEBUDDY_MODEL" in env["WSLENV"].split(":")
    assert "CODEBUDDY_SMALL_FAST_MODEL" in env["WSLENV"].split(":")
    assert "CODEBUDDY_BIG_SLOW_MODEL" in env["WSLENV"].split(":")
    assert "CODEBUDDY_CODE_SUBAGENT_MODEL" in env["WSLENV"].split(":")


def test_bash_env_bridges_custom_agent_model_and_base_url_to_wsl(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )
    monkeypatch.setenv("WSLENV", "")
    monkeypatch.setenv("COMET_EVAL_CUSTOM_MODEL_ENV", "FIXTURE_AGENT_MODEL")
    monkeypatch.setenv("COMET_EVAL_CUSTOM_BASE_URL_ENV", "FIXTURE_AGENT_BASE_URL")
    monkeypatch.setenv("FIXTURE_AGENT_MODEL", "fixture-model")
    monkeypatch.setenv("FIXTURE_AGENT_BASE_URL", "https://fixture.example/v1")

    env = utils._bash_env()

    assert "FIXTURE_AGENT_MODEL" in env["WSLENV"].split(":")
    assert "FIXTURE_AGENT_BASE_URL" in env["WSLENV"].split(":")


def test_run_agent_in_docker_builds_the_selected_adapter_command(monkeypatch, tmp_path: Path):
    calls = []

    def fake_run_shell(script, *args, **kwargs):
        if args[0] == "cleanup-agent-turn":
            return subprocess.CompletedProcess([script, *args], 0, "", "")
        calls.append((script, args, kwargs))
        assert Path(args[3]).read_text(encoding="utf-8") == "inspect the task"
        return subprocess.CompletedProcess([script, *args], 0, "", "")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)

    result = utils.run_agent_in_docker(
        str(tmp_path),
        "inspect the task",
        agent="codex",
        model="test-model",
        timeout=42,
    )

    assert result.returncode == 0
    assert calls[0][1][:-2] == (
        "run-agent",
        str(tmp_path),
        "--prompt-file",
        calls[0][1][3],
        "--agent",
        "codex",
        "--model",
        "test-model",
        "--timeout",
        "42",
    )
    assert calls[0][1][-2] == "--container-name"
    assert re.fullmatch(r"comet-eval-turn-[a-f0-9]{32}", calls[0][1][-1])
    assert not Path(calls[0][1][3]).exists()


@pytest.mark.parametrize("agent", ["claude-code", "codex"])
def test_single_turn_large_prompt_avoids_host_argv_and_cleans_up(monkeypatch, tmp_path, agent):
    prompt = ("中文\r\nline\\path $() `echo no` 'quoted'\n" * 8000) + "no final newline"
    files = []

    def fake_run_shell(script, *args, **kwargs):
        if args[0] == "cleanup-agent-turn":
            return subprocess.CompletedProcess([script, *args], 0, "", "")
        # Reproduce Windows CreateProcess's command-line limit without calling a model.
        if sum(len(str(arg)) for arg in args) > 32767:
            raise OSError(206, "The filename or extension is too long")
        assert prompt not in args
        assert args[2] == "--prompt-file"
        file = Path(args[3])
        files.append(file)
        assert file.read_bytes() == prompt.encode("utf-8")
        if os.name != "nt":
            assert file.stat().st_mode & 0o077 == 0
        return subprocess.CompletedProcess([script, *args], 0, "ok", "")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    assert utils.run_agent_in_docker(tmp_path, prompt, agent=agent).returncode == 0
    assert len(files) == 1
    assert not files[0].exists()


@pytest.mark.parametrize("failure", ["timeout", "exception"])
def test_single_turn_prompt_file_is_removed_on_failure(monkeypatch, tmp_path, failure):
    files = []

    def fake_run_shell(script, *args, **kwargs):
        if args[0] == "cleanup-agent-turn":
            return subprocess.CompletedProcess([script, *args], 0, "", "")
        files.append(Path(args[3]))
        assert files[-1].read_text(encoding="utf-8") == "prompt body"
        if failure == "timeout":
            raise subprocess.TimeoutExpired([script, *args], 1)
        raise RuntimeError("fixture failure")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    if failure == "timeout":
        assert utils.run_agent_in_docker(tmp_path, "prompt body").returncode == 124
    else:
        with pytest.raises(RuntimeError, match="fixture failure"):
            utils.run_agent_in_docker(tmp_path, "prompt body")
    assert not files[0].exists()


@pytest.mark.parametrize("agent", ["claude-code", "codex"])
@pytest.mark.parametrize("input_mode", ["file", "stdin"])
def test_single_turn_runtime_preserves_prompt_stdin_without_body_in_argv(
    tmp_path, agent, input_mode
):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    (fake_bin / agent.replace("-code", "")).write_text(
        "#!/usr/bin/env bash\n"
        'printf "%s\\0" "$@" > "$FIXTURE_ARGS"\n'
        'cat > "$FIXTURE_STDIN"\n'
        'printf \'%s\\n\' \'{"type":"result","result":"fixture ok"}\'\n',
        encoding="utf-8",
    )
    (fake_bin / agent.replace("-code", "")).chmod(0o755)
    prompt = ("正文\r\nback\\slash $() `no` 'x'\n" * 3000) + "exact ending"
    prompt_file = tmp_path / "prompt.txt"
    prompt_file.write_bytes(prompt.encode("utf-8"))
    args_file, stdin_file = tmp_path / "argv.bin", tmp_path / "stdin.bin"
    env = _isolated_fake_agent_env(fake_bin, agent.replace("-code", ""))
    env.update(
        FIXTURE_ARGS=utils._to_bash_path(args_file), FIXTURE_STDIN=utils._to_bash_path(stdin_file)
    )
    command = [
        utils.BASH_EXEC,
        utils._to_bash_path(utils.SHELL_DIR / "run-agent-runtime.sh"),
        agent,
        "fixture-model",
    ]
    if input_mode == "file":
        command.extend(["--prompt-file", utils._to_bash_path(prompt_file)])
    else:
        command.append("--prompt-stdin")
    command.extend(["--", "--fixture-extra"])
    result = subprocess.run(
        command,
        env=env,
        input=prompt.encode("utf-8") if input_mode == "stdin" else None,
        capture_output=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    assert stdin_file.read_bytes() == prompt.encode("utf-8")
    actual_args = args_file.read_bytes().split(b"\0")[:-1]
    assert prompt.encode("utf-8") not in actual_args
    assert b"--fixture-extra" in actual_args
    if agent == "claude-code":
        assert actual_args[0] == b"-p"
        assert actual_args[1] == b"--dangerously-skip-permissions"
    else:
        assert actual_args[0] == b"exec"
        assert b"-" in actual_args


@pytest.mark.parametrize("agent", ["qoder", "codebuddy"])
def test_single_turn_other_adapters_keep_existing_prompt_argument(monkeypatch, tmp_path, agent):
    calls = []
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)

    def fake_run_shell(script, *args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess([script, *args], 0, "ok", "")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)
    assert utils.run_agent_in_docker(tmp_path, "existing body", agent=agent).returncode == 0
    assert calls[0][:5] == ("run-agent", str(tmp_path), "existing body", "--agent", agent)


@pytest.mark.parametrize("agent", ["claude-code", "codex"])
def test_docker_single_turn_transports_prompt_file_readonly_and_streams_stdin(tmp_path, agent):
    prompt = ("大快照\r\npath\\literal $() `not-run`\n" * 8000) + "no trailing newline"
    prompt_file = tmp_path / "prompt.txt"
    prompt_file.write_bytes(prompt.encode("utf-8"))
    args_file, stdin_file = tmp_path / "docker-argv.bin", tmp_path / "docker-stdin.bin"
    script = """
source "$1"
resolve_runtime_image() { printf '%s' fake-image; }
prepare_agent_workspace_owner() { return 0; }
build_env_args() { ENV_ARGS=(); }
build_agent_runtime_mount_args() { RUNTIME_CONFIG_MOUNT_ARGS=(); RUNTIME_CONFIG_TMPFS_ARGS=(); }
build_plugin_args() { PLUGIN_MOUNT_ARGS=(); PLUGIN_CLI_ARGS=(); }
build_langfuse_plugin_args() { LANGFUSE_PLUGIN_MOUNT_ARGS=(); LANGFUSE_PLUGIN_CLI_ARGS=(); }
build_trusted_oracle_mount_args() { TRUSTED_ORACLE_MOUNT_ARGS=(); }
TIMEOUT_CMD=""
docker() { if [[ "$1" == run ]]; then printf '%s\\0' "$@" > "$FIXTURE_ARGS"; cat > "$FIXTURE_STDIN"; fi; }
docker_run_agent "$2" --prompt-file "$3" --agent "$4" --model fixture-model
"""
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            script,
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(tmp_path),
            utils._to_bash_path(prompt_file),
            agent,
        ],
        env={
            **os.environ,
            "FIXTURE_ARGS": utils._to_bash_path(args_file),
            "FIXTURE_STDIN": utils._to_bash_path(stdin_file),
        },
        capture_output=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    actual_args = args_file.read_bytes().split(b"\0")[:-1]
    assert b"-i" in actual_args
    assert any(arg.endswith(b"://opt/comet-eval-prompt.txt:ro") for arg in actual_args)
    assert b"--prompt-stdin" in actual_args
    assert prompt.encode("utf-8") not in actual_args
    assert stdin_file.read_bytes() == prompt.encode("utf-8")


def test_bash_env_bridges_langsmith_hook_log_to_wsl(monkeypatch):
    monkeypatch.setattr(utils.os, "name", "nt")
    monkeypatch.setattr(
        utils,
        "BASH_EXEC",
        r"C:\Users\BENYM\AppData\Local\Microsoft\WindowsApps\bash.exe",
    )
    monkeypatch.setenv("CC_LANGSMITH_LOG_FILE", "/workspace/langsmith-hook.log")

    env = utils._bash_env()

    assert "CC_LANGSMITH_LOG_FILE" in env["WSLENV"].split(":")


def test_docker_loop_passes_langsmith_plugin_args_to_loop_driver():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")

    assert '${PLUGIN_CLI_ARGS[@]+"' in docker_sh
    assert 'bash //opt/scaffold-shell/run-claude-loop.sh "$prompt"' in docker_sh
    assert "CC_LANGSMITH_LOG_FILE" in docker_sh


def test_optional_docker_arrays_use_bash32_nounset_safe_expansion():
    source = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    for name in (
        "EVAL_LABEL_ARGS",
        "ENV_ARGS",
        "COMET_RUNTIME_MOUNT_ARGS",
        "prompt_docker_args",
        "prompt_mount_args",
        "RUNTIME_CONFIG_MOUNT_ARGS",
        "RUNTIME_CONFIG_TMPFS_ARGS",
        "TRUSTED_ORACLE_MOUNT_ARGS",
        "PLUGIN_MOUNT_ARGS",
        "LANGFUSE_PLUGIN_MOUNT_ARGS",
        "PLUGIN_CLI_ARGS",
        "LANGFUSE_PLUGIN_CLI_ARGS",
        "loop_args",
        "cmd",
        "custom_keys",
    ):
        safe = "${" + name + '[@]+"${' + name + '[@]}"}'
        assert safe in source, name
        assert "${" + name + "[@]}" not in source.replace(safe, ""), name
    assert "mapfile" not in source


@pytest.mark.parametrize(
    "entry", ["generic", "validation", "single", "single-timeout", "claude-loop", "agent-loop"]
)
@pytest.mark.parametrize("populated", [False, True])
def test_docker_optional_arrays_preserve_empty_and_quoted_arguments(tmp_path, entry, populated):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    env = _isolated_fake_agent_env(fake_bin, "codex")
    args_file = tmp_path / "docker-argv.bin"
    script = r"""
source "$1"
docker_build() { printf '%s' fake-image; }
resolve_runtime_image() { printf '%s' fake-image; }
prepare_agent_workspace_owner() { :; }
prepare_eval_runtime_data() { COMET_RUNTIME_MOUNT_ARGS=(); }
build_env_args() { ENV_ARGS=(); }
build_agent_runtime_mount_args() { RUNTIME_CONFIG_MOUNT_ARGS=(); RUNTIME_CONFIG_TMPFS_ARGS=(); }
build_plugin_args() { PLUGIN_MOUNT_ARGS=(); PLUGIN_CLI_ARGS=(); }
build_langfuse_plugin_args() { LANGFUSE_PLUGIN_MOUNT_ARGS=(); LANGFUSE_PLUGIN_CLI_ARGS=(); }
build_trusted_oracle_mount_args() { TRUSTED_ORACLE_MOUNT_ARGS=(); }
if [[ "$POPULATED" == 1 ]]; then
  prepare_eval_runtime_data() { COMET_RUNTIME_MOUNT_ARGS=(-v 'runtime with spaces:*' ''); }
  build_env_args() { ENV_ARGS=(-e 'FIXTURE=two words *'); }
  build_agent_runtime_mount_args() {
    RUNTIME_CONFIG_MOUNT_ARGS=(-v 'config with spaces:*');
    RUNTIME_CONFIG_TMPFS_ARGS=(--tmpfs 'tmpfs with spaces:*');
  }
  build_plugin_args() { PLUGIN_MOUNT_ARGS=(-v 'plugin with spaces:*'); PLUGIN_CLI_ARGS=(--plugin-dir 'plugin dir *'); }
fi
TIMEOUT_CMD=""
fixture_timeout() { shift 2; "$@"; }
docker() { if [[ "$1" == run ]]; then printf '%s\0' "$@" > "$FIXTURE_ARGS"; fi; }
case "$3" in
  generic) docker_run "$2" printf 'generic value *';;
  validation) docker_run_command "$2" -- 'printf "validation value *"';;
  single) docker_run_agent "$2" 'prompt value *' --agent claude-code;;
  single-timeout) TIMEOUT_CMD=fixture_timeout; docker_run_agent "$2" 'prompt value *' --agent claude-code;;
  claude-loop) docker_run_claude_loop "$2" 'prompt value *';;
  agent-loop) docker_run_agent_loop "$2" 'prompt value *' --agent codex;;
esac
"""
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            script,
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(tmp_path),
            entry,
        ],
        env={
            **env,
            "FIXTURE_ARGS": utils._to_bash_path(args_file),
            "POPULATED": str(int(populated)),
        },
        capture_output=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    args = args_file.read_bytes().split(b"\0")[:-1]
    assert b"fake-image" in args
    assert args.count(b"") == int(populated) + int(entry.startswith("single"))
    if populated:
        assert b"runtime with spaces:*" in args
        if entry != "validation":
            assert b"FIXTURE=two words *" in args
        if entry not in {"generic", "validation"}:
            assert b"config with spaces:*" in args
            assert b"tmpfs with spaces:*" in args
        if entry.startswith("single") or entry == "claude-loop":
            assert b"plugin dir *" in args
    if entry not in {"generic", "validation"}:
        assert b"prompt value *" in args


def test_application_runtime_metadata_parses_without_bash4_builtins(tmp_path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    env = _isolated_fake_agent_env(fake_bin, "codex")
    script = r"""
source "$1"
mapfile() { echo 'Bash 4-only builtin used' >&2; return 99; }
build_env_args
build_agent_runtime_mount_args
printf '%s\0' ${ENV_ARGS[@]+"${ENV_ARGS[@]}"}
"""
    context = {
        "preview": {
            "application": {"id": "example-app", "version": "1.0.0"},
            "runtimeIdentityHash": "fixture-hash",
        }
    }
    result = subprocess.run(
        [utils.BASH_EXEC, "-c", script, "_", utils._to_bash_path(utils.SHELL_DIR / "docker.sh")],
        env={**env, "COMET_APPLICATION_EVAL_CONTEXT": json.dumps(context)},
        capture_output=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    args = result.stdout.split(b"\0")[:-1]
    assert b"COMET_EVAL_APPLICATION_ID=example-app" in args
    assert b"COMET_EVAL_APPLICATION_VERSION=1.0.0" in args
    assert b"COMET_EVAL_APPLICATION_HASH=fixture-hash" in args


def test_claude_loop_timeout_force_removes_its_named_container(monkeypatch, tmp_path: Path):
    calls = []

    def fake_run_shell(script, *args, **kwargs):
        calls.append((script, args, kwargs))
        if args[0] == "run-claude-loop":
            raise subprocess.TimeoutExpired([script, *args], timeout=42)
        return subprocess.CompletedProcess([script, *args], 0, "", "")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)

    result = utils.run_claude_loop_in_docker(tmp_path, ["prompt"], timeout=42)

    assert result.returncode == 124
    assert calls[0][1][0] == "run-claude-loop"
    assert calls[1][1] == ("cleanup-claude-loop", tmp_path)

    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    assert '--name "$container_name"' in docker_sh
    assert "cleanup-claude-loop" in docker_sh


def test_agent_loop_timeout_force_removes_its_named_container(monkeypatch, tmp_path: Path):
    calls = []

    def fake_run_shell(script, *args, **kwargs):
        calls.append((script, args, kwargs))
        if args[0] == "run-agent-loop":
            raise subprocess.TimeoutExpired([script, *args], timeout=42)
        return subprocess.CompletedProcess([script, *args], 0, "", "")

    monkeypatch.setattr(utils, "run_shell", fake_run_shell)

    result = utils.run_agent_loop_in_docker(
        str(tmp_path), ["prompt", "--agent", "codex"], timeout=42
    )

    assert result.returncode == 124
    assert calls[0][1][0] == "run-agent-loop"
    assert calls[1][1] == ("cleanup-agent-loop", str(tmp_path))


@pytest.mark.parametrize(
    ("runner", "run_mode", "cleanup_mode"),
    [
        ("run_claude_loop_in_docker", "run-claude-loop", "cleanup-claude-loop"),
        ("run_agent_loop_in_docker", "run-agent-loop", "cleanup-agent-loop"),
    ],
)
def test_loop_timeout_cleans_child_before_draining_inherited_pipe(
    monkeypatch, tmp_path: Path, runner: str, run_mode: str, cleanup_mode: str
):
    """A timed-out Bash wrapper must not wait for its output-holding child."""
    shell_dir = tmp_path / "shell"
    shell_dir.mkdir()
    (shell_dir / "docker.sh").write_text(
        "#!/usr/bin/env bash\n"
        'case "$1" in\n'
        f'  {run_mode}) sleep 5 & echo $! > "$2/child.pid"; wait ;;\n'
        f'  {cleanup_mode}) touch "$2/cleaned"; '
        'kill "$(cat "$2/child.pid")" 2>/dev/null || true ;;\n'
        "esac\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(utils, "SHELL_DIR", shell_dir)

    started = time.monotonic()
    result = getattr(utils, runner)(tmp_path, ["prompt"], timeout=0.2)
    elapsed = time.monotonic() - started

    assert result.returncode == 124
    assert (tmp_path / "cleaned").exists()
    assert elapsed < 3


def test_docker_subject_run_uses_controller_verified_immutable_image_identity():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")

    assert "docker_execution_identity" in docker_sh
    assert "claude --version" in docker_sh
    assert "runtime_image_id" in docker_sh
    assert 'image_id=$(resolve_runtime_image "$dir" "$expected_image_id" "$agent")' in docker_sh
    assert 'docker_run_agent "$@" --agent claude-code' in docker_sh
    assert '"$image_id"' in docker_sh


def test_docker_script_dispatches_all_supported_agent_clis():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    runtime_sh = (utils.SHELL_DIR / "run-agent-runtime.sh").read_text(encoding="utf-8")

    assert "run-agent" in docker_sh
    assert "codex exec" in runtime_sh
    assert "qodercli" in runtime_sh
    assert "QODER_PERSONAL_ACCESS_TOKEN" in docker_sh
    assert "codebuddy" in runtime_sh
    assert "CODEBUDDY_API_KEY" in docker_sh

    overlay = (utils.SHELL_DIR.parent / "docker" / "agent-overlay.Dockerfile").read_text(
        encoding="utf-8"
    )
    assert "@tencent-ai/codebuddy-code" in overlay


def test_codebuddy_forwards_official_model_variant_environment_variables():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")

    assert "CODEBUDDY_SMALL_FAST_MODEL" in docker_sh
    assert "CODEBUDDY_BIG_SLOW_MODEL" in docker_sh
    assert "CODEBUDDY_CODE_SUBAGENT_MODEL" in docker_sh


@pytest.mark.parametrize("value", ["false", None])
def test_docker_forwards_explicit_tool_search_compatibility_without_forcing_it(value):
    environment = dict(os.environ)
    environment.pop("ENABLE_TOOL_SEARCH", None)
    if value is not None:
        environment["ENABLE_TOOL_SEARCH"] = value
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'source "$1"; build_env_args; printf "%s\\n" ${ENV_ARGS[@]+"${ENV_ARGS[@]}"}',
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
        ],
        env=environment,
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=True,
    )
    assert ("ENABLE_TOOL_SEARCH" in result.stdout.splitlines()) is (value is not None)


def test_codex_commands_use_explicit_openai_base_url_config():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    loop_sh = (utils.SHELL_DIR / "run-claude-loop.sh").read_text(encoding="utf-8")

    assert "base_url = " in (utils.SHELL_DIR / "agent-runtime-config.sh").read_text(
        encoding="utf-8"
    )
    assert 'model_provider = "comet-eval"' in (
        utils.SHELL_DIR / "agent-runtime-config.sh"
    ).read_text(encoding="utf-8")
    assert "openai_base_url=$OPENAI_BASE_URL" not in docker_sh
    assert "openai_base_url=$OPENAI_BASE_URL" not in loop_sh


def test_agent_runtime_credentials_use_ephemeral_cli_config_roots():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    config_sh = (utils.SHELL_DIR / "agent-runtime-config.sh").read_text(encoding="utf-8")

    assert "run-agent-runtime.sh" in docker_sh
    assert "--tmpfs" in docker_sh
    assert "bash //opt/scaffold-shell/run-agent-runtime.sh" in docker_sh
    assert "/home/agent/.codex" in docker_sh
    assert "/home/agent/.qoder" in docker_sh
    assert "/home/agent/.codebuddy" in docker_sh
    assert 'env_key = "OPENAI_API_KEY"' in config_sh
    assert 'model_provider = "comet-eval"' in config_sh
    assert '"apiKeyHelper"' in config_sh
    assert "CODEBUDDY_API_KEY" in config_sh
    assert "QODER_CONFIG_DIR" in config_sh
    assert "config.toml" in config_sh
    assert "settings.json" in config_sh


def test_agent_runtime_config_is_agent_only_and_docker_does_not_inline_secrets():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    config_sh = (utils.SHELL_DIR / "agent-runtime-config.sh").read_text(encoding="utf-8")
    generic_run = docker_sh.split("docker_run() {", 1)[1].split("# Run Claude CLI in Docker", 1)[0]

    assert "COMET_EVAL_CODEBUDDY_CONFIG_DIR" in config_sh
    assert 'ENV_ARGS+=("-e" "$key")' in docker_sh
    assert 'ENV_ARGS+=("-e" "$key=${!key}")' not in docker_sh
    assert "build_agent_runtime_mount_args" not in generic_run


def test_agent_runtime_config_files_never_contain_credential_literals(tmp_path):
    codex_home = utils._to_bash_path(tmp_path / "codex")
    qoder_home = utils._to_bash_path(tmp_path / "qoder")
    codebuddy_home = utils._to_bash_path(tmp_path / "codebuddy")
    script = utils._to_bash_path(utils.SHELL_DIR / "agent-runtime-config.sh")
    env = dict(os.environ)
    env.update(
        {
            "CODEX_HOME": codex_home,
            "QODER_CONFIG_DIR": qoder_home,
            "COMET_EVAL_CODEBUDDY_CONFIG_DIR": codebuddy_home,
            "OPENAI_API_KEY": "codex-sentinel",
            "OPENAI_BASE_URL": "https://codex.example/v1",
            "CODEBUDDY_API_KEY": "codebuddy-sentinel",
            "CODEBUDDY_BASE_URL": "https://codebuddy.example/v1",
        }
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            f'source "{script}"; '
            'prepare_agent_runtime_config codex "subject-model"; '
            'prepare_agent_runtime_config qoder "subject-model"; '
            'prepare_agent_runtime_config codebuddy "subject-model"',
        ],
        env=utils._bash_env(env),
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    config_text = (tmp_path / "codex" / "config.toml").read_text(encoding="utf-8")
    settings_text = (tmp_path / "codebuddy" / "settings.json").read_text(encoding="utf-8")
    helper_text = (tmp_path / "codebuddy" / "api-key-helper.sh").read_text(encoding="utf-8")

    assert 'env_key = "OPENAI_API_KEY"' in config_text
    assert "codex-sentinel" not in config_text
    assert '"apiKeyHelper"' in settings_text
    assert "codebuddy-sentinel" not in settings_text
    assert "codebuddy-sentinel" not in helper_text
    assert "CODEBUDDY_API_KEY" in helper_text
    assert not list((tmp_path / "qoder").iterdir())


def test_codebuddy_api_key_helper_prefers_auth_token_without_persisting_it(tmp_path):
    codebuddy_home = utils._to_bash_path(tmp_path / "codebuddy")
    script = utils._to_bash_path(utils.SHELL_DIR / "agent-runtime-config.sh")
    env = dict(os.environ)
    env.update(
        {
            "COMET_EVAL_CODEBUDDY_CONFIG_DIR": codebuddy_home,
            "CODEBUDDY_AUTH_TOKEN": "auth-token-sentinel",
            "CODEBUDDY_API_KEY": "api-key-sentinel",
        }
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            f'source "{script}"; '
            'prepare_agent_runtime_config codebuddy "subject-model"; '
            'bash "$COMET_EVAL_CODEBUDDY_CONFIG_DIR/api-key-helper.sh"',
        ],
        env=utils._bash_env(env),
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout == "auth-token-sentinel"
    helper_text = (tmp_path / "codebuddy" / "api-key-helper.sh").read_text(encoding="utf-8")
    assert "auth-token-sentinel" not in helper_text
    assert "api-key-sentinel" not in helper_text


def test_user_authored_validation_commands_receive_no_agent_or_reporting_secrets():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    command_block = docker_sh.split("docker_run_command() {", 1)[1].split(
        "# Run Python script in Docker", 1
    )[0]

    assert "build_env_args" not in command_block
    assert "ENV_ARGS" not in command_block


@pytest.mark.parametrize(
    "command",
    [
        "docker_run",
        "docker_run_command",
        "docker_run_agent",
        "docker_run_claude_loop",
        "docker_run_agent_loop",
    ],
)
def test_eval_containers_share_case_scoped_comet_data_outside_the_workspace(tmp_path, command):
    (tmp_path / "_eval_current_comet").mkdir()
    log = tmp_path / "docker-args.txt"
    script = """
source "$1"
docker_build() { printf '%s' fake-image; }
resolve_runtime_image() { printf '%s' fake-image; }
prepare_agent_workspace_owner() { return 0; }
build_env_args() { ENV_ARGS=(); }
build_agent_runtime_mount_args() { RUNTIME_CONFIG_MOUNT_ARGS=(); RUNTIME_CONFIG_TMPFS_ARGS=(); }
build_plugin_args() { PLUGIN_MOUNT_ARGS=(); PLUGIN_CLI_ARGS=(); }
build_langfuse_plugin_args() { LANGFUSE_PLUGIN_MOUNT_ARGS=(); LANGFUSE_PLUGIN_CLI_ARGS=(); }
build_trusted_oracle_mount_args() { TRUSTED_ORACLE_MOUNT_ARGS=(); }
TIMEOUT_CMD=""
docker() { printf '%s\\n' "$*" >> "$FIXTURE_ARGS"; }
"$3" "$2" 'Test prompt' --agent claude-code --max-turns 1 || exit $?
cleanup_eval_runtime_data "$2"
"""
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            script,
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(tmp_path),
            command,
        ],
        env={**os.environ, "FIXTURE_ARGS": utils._to_bash_path(log)},
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    calls = log.read_text()
    assert "COMET_DATA_DIR=//opt/comet-eval-data" in calls
    assert "comet-eval-data-" in calls
    assert "://opt/comet-eval-data" in calls
    assert "volume ls -q --filter" in calls
    assert not (tmp_path / ".eval-runtime-volume").exists()


def test_docker_harness_mounts_langfuse_official_plugin_and_enables_trace_image():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")
    overlay = (utils.SHELL_DIR.parent / "docker" / "agent-overlay.Dockerfile").read_text(
        encoding="utf-8"
    )

    assert "LANGFUSE_TRAJECTORY_PLUGIN_DIR" in docker_sh
    assert "build_langfuse_plugin_args" in docker_sh
    assert "comet-langfuse-plugin" in docker_sh
    assert "LANGFUSE_ENABLED" in overlay


def test_interaction_driver_accepts_the_selected_agent():
    loop_sh = (utils.SHELL_DIR / "run-claude-loop.sh").read_text(encoding="utf-8")

    assert "--agent" in loop_sh
    assert "codex exec" in loop_sh
    assert "qodercli" in loop_sh
    assert "codebuddy" in loop_sh


def test_docker_harness_has_no_native_review_sidecar_contract():
    docker_sh = (utils.SHELL_DIR / "docker.sh").read_text(encoding="utf-8")

    assert "native_review_sidecar" not in docker_sh
    assert "NATIVE_REVIEW_CONTROLLER_VOLUME" not in docker_sh
    assert "COMET_NATIVE_REVIEW_VERIFIER_URL" not in docker_sh


def _get_image_name(directory: Path) -> str:
    """Resolve the image name for a workspace directory via docker.sh (bash required)."""
    script = (
        'source "$1"; '
        'image=$(get_image_name "$2") || { echo "image lookup failed"; exit 1; }; '
        'echo "image=$image"'
    )
    try:
        result = subprocess.run(
            [
                utils.BASH_EXEC,
                "-c",
                script,
                "_",
                utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
                utils._to_bash_path(directory),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
    except FileNotFoundError:
        pytest.skip("bash not available")
    assert result.returncode == 0, f"get_image_name failed (stderr: {result.stderr})"
    return result.stdout.strip()


def _get_custom_image_name(directory: Path, *, version: str) -> str:
    """Resolve a custom-agent image name with the selected install metadata."""
    script = (
        'source "$1"; '
        'image=$(get_image_name "$2" fixture-agent) || { echo "image lookup failed"; exit 1; }; '
        'echo "image=$image"'
    )
    environment = {
        **os.environ,
        "COMET_EVAL_CUSTOM_AGENT_ID": "fixture-agent",
        "COMET_EVAL_CUSTOM_EXECUTABLE": "fixture-agent-cli",
        "COMET_EVAL_CUSTOM_INSTALL_KIND": "npm",
        "COMET_EVAL_CUSTOM_INSTALL_PACKAGE": "fixture-agent-package",
        "COMET_EVAL_CUSTOM_INSTALL_VERSION": version,
    }
    try:
        result = subprocess.run(
            [
                utils.BASH_EXEC,
                "-c",
                script,
                "_",
                utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
                utils._to_bash_path(directory),
            ],
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
        )
    except FileNotFoundError:
        pytest.skip("bash not available")
    assert result.returncode == 0, f"get_image_name failed (stderr: {result.stderr})"
    return result.stdout.strip()


def test_get_image_name_falls_back_to_environment_dockerfile(tmp_path: Path):
    """get_image_name() resolves environment/Dockerfile when dir/Dockerfile is absent.

    docker_build() falls back to environment/Dockerfile, so get_image_name() must
    apply the same rule; otherwise the fallback in docker_build() is dead code and
    building a workspace that only carries an environment/Dockerfile always fails.
    """
    env_dir = tmp_path / "environment"
    env_dir.mkdir()
    (env_dir / "Dockerfile").write_text("FROM python:3.11-slim\n", encoding="utf-8")

    root_dir = tmp_path / "root"
    root_dir.mkdir()
    (root_dir / "Dockerfile").write_text("FROM python:3.11-slim\n", encoding="utf-8")
    assert _get_image_name(tmp_path) == _get_image_name(root_dir)


def test_get_image_name_prefers_root_dockerfile_over_environment(tmp_path: Path):
    """When both dir/Dockerfile and environment/Dockerfile exist, prefer the root one.

    The environment/ fallback only applies when the root Dockerfile is absent, mirroring
    docker_build()'s resolution order.
    """
    root_only = tmp_path / "root-only"
    root_only.mkdir()
    (root_only / "Dockerfile").write_text("FROM node:22\n", encoding="utf-8")

    both = tmp_path / "both"
    both.mkdir()
    (both / "Dockerfile").write_text("FROM node:22\n", encoding="utf-8")
    both_env = both / "environment"
    both_env.mkdir()
    (both_env / "Dockerfile").write_text("FROM python:3.11-slim\n", encoding="utf-8")

    env_only = tmp_path / "env-only"
    env_only.mkdir()
    env_only_env = env_only / "environment"
    env_only_env.mkdir()
    (env_only_env / "Dockerfile").write_text("FROM python:3.11-slim\n", encoding="utf-8")

    assert _get_image_name(root_only) == _get_image_name(both)
    assert _get_image_name(both) != _get_image_name(env_only)


def test_custom_image_name_changes_when_install_version_changes(tmp_path: Path):
    (tmp_path / "Dockerfile").write_text("FROM python:3.11-slim\n", encoding="utf-8")
    first = _get_custom_image_name(tmp_path, version="1.0.0")
    second = _get_custom_image_name(tmp_path, version="2.0.0")
    assert first != second


def test_run_claude_fixture_defaults_langsmith_hook_log_path():
    conftest_py = (Path(__file__).resolve().parents[1] / "conftest.py").read_text(encoding="utf-8")

    assert 'os.environ["CC_LANGSMITH_LOG_FILE"] = "/workspace/langsmith-hook.log"' in conftest_py


def test_claude_loop_applies_plugin_args_to_subject_turns_only():
    loop_sh = (utils.SHELL_DIR / "run-claude-loop.sh").read_text(encoding="utf-8")

    assert "PLUGIN_ARGS=()" in loop_sh
    assert "shopt -s nocasematch" in loop_sh
    assert "DECISION_REPLY=" in loop_sh
    assert 'USER_REPLY="$DECISION_REPLY"' in loop_sh
    assert 'bash "$SCRIPT_DIR/decision-point.sh" "$RESULT_TEXT"' in loop_sh
    assert 'bash "$SCRIPT_DIR/completion-point.sh" "$RESULT_TEXT"' in loop_sh
    assert loop_sh.index("workflow completion detected") < loop_sh.index(
        'bash "$SCRIPT_DIR/decision-point.sh" "$RESULT_TEXT"'
    )
    assert 'SUBJECT_PROMPT="${FRESH_PROMPT:-$PROMPT}"' in loop_sh
    assert 'run_agent_turn "$SUBJECT_PROMPT" "" "subject"' in loop_sh
    assert 'role_plugin_args=(${PLUGIN_ARGS[@]+"${PLUGIN_ARGS[@]}"})' in loop_sh
    assert 'claude -p "$prompt" ${role_plugin_args[@]+"${role_plugin_args[@]}"}' in loop_sh
    assert 'run_agent_turn "$USER_REPLY" "$SESSION_ID" "subject"' in loop_sh
    assert "fresh resume boundary detected" in loop_sh
    assert 'claude -p "$sim_prompt" "${PLUGIN_ARGS[@]}"' not in loop_sh
    assert 'if ! rm -f -- "$SIMULATOR_PROMPT_FILE"; then' in loop_sh
    assert loop_sh.index('rm -f -- "$SIMULATOR_PROMPT_FILE"') < loop_sh.index(
        'RAW=$(run_agent_turn "$SUBJECT_PROMPT"'
    )


def test_claude_loop_surfaces_subject_resume_failure(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_claude = fake_bin / "claude"
    fake_claude.write_text(
        """#!/usr/bin/env bash
for arg in "$@"; do
  if [[ "$arg" == "--resume" ]]; then
    echo "resume failed stdout diagnostic"
    echo "resume failed diagnostic" >&2
    exit 42
  fi
done
printf '%s\n' '{"type":"system","session_id":"session-1"}'
printf '%s\n' '{"type":"result","subtype":"success","session_id":"session-1","result":"Should abbreviations end a sentence?"}'
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_claude.chmod(0o755)

    env = _isolated_fake_agent_env(fake_bin, "claude")
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--max-turns",
            "2",
            "--decision-pattern",
            "abbreviation",
            "--decision-reply",
            "Use an explicit abbreviation list.",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )

    assert result.returncode != 0
    assert "resume failed stdout diagnostic" in result.stderr
    assert "resume failed diagnostic" in result.stderr
    assert "subject turn 2 failed" in result.stderr
    from scaffold.python.logging import extract_events, parse_output

    invocations = extract_events(parse_output(result.stdout))["invocations"]
    assert [invocation["exit_code"] for invocation in invocations] == [0, 42]
    assert len({invocation["invocation_id"] for invocation in invocations}) == 2


@pytest.mark.parametrize("pause_on_resume", [False, True])
@pytest.mark.parametrize("trailing_newline", [False, True])
def test_claude_loop_timeout_keeps_completed_and_running_subject_events(
    tmp_path: Path, pause_on_resume: bool, trailing_newline: bool
):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    pid_file = tmp_path / "agent.pid"
    fake = fake_bin / "claude"
    fake.write_text(
        "#!/usr/bin/env bash\n"
        'printf "%s\\n" \'{"type":"system","session_id":"subject-1"}\'\n'
        'printf "%s\\n" \'{"type":"assistant","message":{"content":[{"type":"tool_use","id":"skill-1","name":"Skill","input":{"skill":"comet"}}]}}\'\n'
        'if [[ "$PAUSE_ON_RESUME" == "1" && "$*" != *"--resume"* ]]; then\n'
        '  printf "%s\\n" \'{"type":"result","result":"Question: Which approach should be used?"}\'\n'
        "  exit 0\n"
        "fi\n"
        'echo "$BASHPID" > "$AGENT_PID_FILE"\n'
        'printf "subject is still running${DIAGNOSTIC_NEWLINE}" >&2\n'
        "exec sleep 60\n",
        encoding="utf-8",
        newline="\n",
    )
    fake.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["AGENT_PID_FILE"] = utils._to_bash_path(pid_file)
    env["PAUSE_ON_RESUME"] = "1" if pause_on_resume else "0"
    env["DIAGNOSTIC_NEWLINE"] = "\n" if trailing_newline else ""
    try:
        with pytest.raises(subprocess.TimeoutExpired) as caught:
            utils.run_shell(
                "run-claude-loop.sh",
                "Implement the task.",
                "--max-turns",
                "2",
                "--decision-reply",
                "Use the recommended approach.",
                timeout=18 if os.name == "nt" else 3,
                check=False,
                env=env,
                capture_to_file=True,
            )
        assert pid_file.exists(), caught.value.stderr
        assert "subject is still running" in caught.value.stderr
        from scaffold.python.logging import extract_events, parse_output

        events = extract_events(parse_output(caught.value.stdout))
        assert "comet" in events["skills_invoked"]
        assert len(events["invocations"]) == (2 if pause_on_resume else 1)
        if pause_on_resume:
            assert events["invocations"][0]["exit_code"] == 0
        assert events["invocations"][-1]["exit_code"] is None
    finally:
        if pid_file.exists():
            subprocess.run(
                [
                    utils.BASH_EXEC,
                    "-c",
                    'kill "$1" 2>/dev/null || true',
                    "_",
                    pid_file.read_text().strip(),
                ],
                env=env,
                capture_output=True,
                check=False,
                timeout=5,
            )


@pytest.mark.parametrize("times_out", [False, True])
def test_docker_loop_streams_subject_evidence_without_simulator_output(
    tmp_path: Path, times_out: bool
):
    environment = (
        Path(__file__).resolve().parents[2] / "tasks/comet-classic-layout-lifecycle/environment"
    )
    image = _get_image_name(environment).removeprefix("image=")
    try:
        available = subprocess.run(
            ["docker", "image", "inspect", image], capture_output=True, check=False, timeout=10
        )
    except (OSError, subprocess.TimeoutExpired):
        pytest.skip("Docker is unavailable")
    if available.returncode:
        pytest.skip("cached Classic Eval image is unavailable")
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake = fake_bin / "claude"
    fake.write_text(
        """#!/usr/bin/env bash
if [[ "$COMET_EVAL_AGENT_ROLE" == "simulator" ]]; then
  printf '%s\n' '{"type":"system","session_id":"private-simulator"}'
  printf '%s\n' '{"type":"result","result":"Proceed with the recommended approach."}'
  exit 0
fi
printf '%s\n' '{"type":"system","session_id":"subject-1"}'
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"skill-1","name":"Skill","input":{"skill":"comet"}}]}}'
if [[ "$*" != *"--resume"* ]]; then
  printf '%s\n' '{"type":"result","result":"Question: Which approach should be used?"}'
elif [[ "$FIXTURE_TIMEOUT" == "1" ]]; then
  echo "subject is still running" >&2
  exec sleep 60
else
  printf '%s\n' '{"type":"result","result":"Workflow completed through all phases and archived."}'
fi
""",
        encoding="utf-8",
        newline="\n",
    )
    fake.chmod(0o755)
    result = subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "-v",
            f"{tmp_path}:/fixture:ro",
            "-v",
            f"{utils.SHELL_DIR.parent}:/harness:ro",
            "-e",
            "PATH=/fixture/bin:/usr/local/bin:/usr/bin:/bin",
            "-e",
            f"FIXTURE_TIMEOUT={int(times_out)}",
            image,
            "timeout",
            "3",
            "bash",
            "/harness/shell/run-claude-loop.sh",
            "Implement the task.",
            "--max-turns",
            "2",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
        check=False,
    )
    assert result.returncode == (124 if times_out else 0), result.stderr
    from scaffold.python.logging import extract_events, parse_output

    events = extract_events(parse_output(result.stdout))
    assert "comet" in events["skills_invoked"]
    assert len(events["invocations"]) == 2
    assert events["invocations"][0]["exit_code"] == 0
    assert events["invocations"][-1]["exit_code"] == (None if times_out else 0)
    assert "private-simulator" not in result.stdout
    if times_out:
        assert "subject is still running" in result.stderr


def test_claude_loop_surfaces_simulator_failure(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_claude = fake_bin / "claude"
    fake_claude.write_text(
        """#!/usr/bin/env bash
if [[ "$COMET_EVAL_AGENT_ROLE" == "simulator" ]]; then
  echo "simulator failed" >&2
  exit 44
fi
printf '%s\n' '{"type":"system","session_id":"subject-1"}'
printf '%s\n' '{"type":"result","subtype":"success","session_id":"subject-1","result":"Question: Which option should be used? Recommendation: A."}'
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_claude.chmod(0o755)

    env = _isolated_fake_agent_env(fake_bin, "claude")
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--max-turns",
            "2",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )

    assert result.returncode == 44
    assert "simulator turn failed (exit 44)" in result.stderr


def test_non_claude_loop_does_not_inherit_anthropic_model(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    captured_args = tmp_path / "codex-args.txt"
    fake_codex = fake_bin / "codex"
    fake_codex.write_text(
        """#!/usr/bin/env bash
printf '%s\n' "$*" > "$CAPTURED_CODEX_ARGS"
printf '%s\n' '{"type":"thread.started","thread_id":"subject-1"}'
printf '%s\n' '{"type":"result","result":"Workflow completed through all phases and archived."}'
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_codex.chmod(0o755)

    env = _isolated_fake_agent_env(fake_bin, "codex")
    env["ANTHROPIC_MODEL"] = "claude-only-model"
    env["CAPTURED_CODEX_ARGS"] = utils._to_bash_path(captured_args)
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--agent",
            "codex",
            "--max-turns",
            "1",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )

    assert result.returncode == 0, result.stderr
    assert "claude-only-model" not in captured_args.read_text(encoding="utf-8")


def test_claude_loop_consumes_deterministic_reply_steps_in_order(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_claude = fake_bin / "claude"
    fake_claude.write_text(
        """#!/usr/bin/env bash
prompt=""
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "-p" ]]; then
    prompt="$2"
    break
  fi
  shift
done
printf '%s\n' '{"type":"system","session_id":"session-1"}'
case "$prompt" in
  "First reply.")
    printf '%s\n' '{"type":"result","subtype":"success","session_id":"session-1","result":"Question: Which second choice should be used? Recommendation: B. Impact: changes output."}'
    ;;
  "Second reply.")
    printf '%s\n' '{"type":"result","subtype":"success","session_id":"session-1","result":"Workflow completed through all phases and archived."}'
    ;;
  *)
    printf '%s\n' '{"type":"result","subtype":"success","session_id":"session-1","result":"Question: Which first choice should be used? Recommendation: A. Impact: changes output."}'
    ;;
esac
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_claude.chmod(0o755)

    env = _isolated_fake_agent_env(fake_bin, "claude")
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--max-turns",
            "3",
            "--decision-reply-step",
            "First reply.",
            "--decision-reply-step",
            "Second reply.",
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )

    assert result.returncode == 0, result.stderr
    assert result.stderr.count("deterministic decision reply applied") == 2
    assert "workflow completion detected" in result.stderr


def test_claude_loop_removes_private_simulator_prompt_before_subject_run(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_claude = fake_bin / "claude"
    fake_claude.write_text(
        """#!/usr/bin/env bash
if [[ -e "$SIMULATOR_LEAK_PATH" ]]; then
  echo "private simulator prompt leaked to subject" >&2
  exit 43
fi
printf '%s\n' '{"type":"system","session_id":"session-1"}'
printf '%s\n' '{"type":"result","subtype":"success","session_id":"session-1","result":"Workflow completed through all phases and archived."}'
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_claude.chmod(0o755)
    simulator_prompt = tmp_path / ".eval-simulator-prompt.txt"
    simulator_prompt.write_text("private fixed decisions", encoding="utf-8")

    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["SIMULATOR_LEAK_PATH"] = utils._to_bash_path(simulator_prompt)
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--max-turns",
            "1",
            "--simulator-prompt-file",
            utils._to_bash_path(simulator_prompt),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )

    assert result.returncode == 0, result.stderr
    assert "private simulator prompt leaked" not in result.stderr
    assert not simulator_prompt.exists()


def test_claude_loop_custom_simulator_receives_full_task_scenario_and_current_wait(tmp_path: Path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake_claude = fake_bin / "claude"
    fake_claude.write_text(
        """#!/usr/bin/env bash
prompt=""
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "-p" ]]; then prompt="$2"; break; fi
  shift
done
if [[ -e "$PRIVATE_SIMULATOR_FILE" ]]; then exit 45; fi
printf '%s\n' '{"type":"system","session_id":"isolated-session"}'
if [[ "$COMET_EVAL_AGENT_ROLE" == "simulator" ]]; then
  printf '%s' "$prompt" > "$SIMULATOR_CAPTURE"
  if [[ "$prompt" == *"CASE_REJECT_IMPLEMENTATION"* && "$prompt" == *"CURRENT_WAIT_END"* ]]; then
    printf '%s\n' '{"type":"result","result":"rejected"}'
  else
    printf '%s\n' '{"type":"result","result":"approved"}'
  fi
elif [[ "$prompt" == "rejected" || "$prompt" == "approved" ]]; then
  python3 -c 'import json,sys;print(json.dumps({"type":"result","result":"Workflow completed through all phases and archived. Choice="+sys.argv[1]}))' "$prompt"
else
  python3 -c 'import json;print(json.dumps({"type":"result","result":"Please confirm the current Wait? "+"x"*3500+" CURRENT_WAIT_END authorize-implementation"}))'
fi
""",
        encoding="utf-8",
        newline="\n",
    )
    fake_claude.chmod(0o755)
    private = tmp_path / "simulator-instructions.txt"
    private.write_text(
        "Choose approval or rejection according to the task scenario.", encoding="utf-8"
    )
    captured = tmp_path / "simulator-input.txt"
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["PRIVATE_SIMULATOR_FILE"] = utils._to_bash_path(private)
    env["SIMULATOR_CAPTURE"] = utils._to_bash_path(captured)
    task = (
        "Original case context\n"
        + "y" * 3500
        + "\nCASE_REJECT_IMPLEMENTATION: reject authorize-implementation."
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            task,
            "--max-turns",
            "2",
            "--simulator-prompt-file",
            utils._to_bash_path(private),
        ],
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    actual = captured.read_text(encoding="utf-8")
    assert task in actual
    assert "CURRENT_WAIT_END" in actual
    assert "Choice=rejected" in result.stdout
    assert not private.exists()


def test_decision_point_detector_rejects_completion_statements():
    statement = "Implementation is complete and the artifacts provide the requested evidence."
    punctuation_summary = "Done. The counter recognizes ., !, and ? terminators."
    question = "Please confirm whether abbreviations should end a sentence."

    statement_result = utils.run_shell("decision-point.sh", statement, check=False)
    punctuation_result = utils.run_shell("decision-point.sh", punctuation_summary, check=False)
    question_result = utils.run_shell("decision-point.sh", question, check=False)

    assert statement_result.returncode == 1
    assert punctuation_result.returncode == 1
    assert question_result.returncode == 0


def test_decision_point_detector_rejects_multiline_archived_decision_summary():
    result = utils.run_shell(
        "decision-point.sh",
        """Change archived successfully.
1. Should abbreviations end sentences — No.
2. Consecutive terminators (`?!`) count as one boundary.
All verification checks passed.""",
        check=False,
    )

    assert result.returncode == 1


def test_decision_point_patterns_require_an_unresolved_decision_signal():
    ordinary = utils.run_shell(
        "decision-point.sh",
        "The brief records abbreviation behavior.",
        "abbreviation",
        check=False,
    )
    unresolved = utils.run_shell(
        "decision-point.sh",
        "Abbreviation behavior is unresolved; I need your decision before continuing.",
        "abbreviation",
        check=False,
    )

    assert ordinary.returncode == 1
    assert unresolved.returncode == 0


def test_decision_point_detector_accepts_question_followed_by_recommendation_and_impact():
    result = utils.run_shell(
        "decision-point.sh",
        """How should abbreviations affect sentence boundaries?

Recommendation: Ignore a small explicit list.
Impact: Counts remain intuitive, but the list needs maintenance.""",
        check=False,
    )

    assert result.returncode == 0


def test_decision_point_detector_accepts_batch_labels_and_reply_confirmation():
    labelled_question = utils.run_shell(
        "decision-point.sh",
        """**1. Question:** Whether abbreviations such as `e.g.` end a sentence.
**Recommendation:** No.
**Impact:** Counts stay intuitive.""",
        check=False,
    )
    reply_confirmation = utils.run_shell(
        "decision-point.sh",
        'Please reply **"confirmed"** to approve this shared understanding.',
        check=False,
    )

    assert labelled_question.returncode == 0
    assert reply_confirmation.returncode == 0


def test_decision_point_detector_accepts_archive_choice_request():
    result = utils.run_shell(
        "decision-point.sh",
        "Archive is pending confirmation.\nA. Archive locally\nE. Leave pending\nReply one of A–E.",
        check=False,
    )

    assert result.returncode == 0


def test_decision_point_detector_accepts_numbered_archive_reply():
    result = utils.run_shell(
        "decision-point.sh",
        "Archive is pending. Reply `Q10: A`, `Q10: D`, or `Q10: E`. "
        "I will not archive until you choose.",
        check=False,
    )

    assert result.returncode == 0


@pytest.mark.parametrize(
    "text",
    [
        "Please reply 1 or 2.",
        "Please reply **1** or **2**",
        "The new delivery scope is above.\nReply 1 or 2.",
    ],
)
def test_decision_point_detector_accepts_plain_numeric_approval_options(text):
    assert utils.run_shell("decision-point.sh", text, check=False).returncode == 0


@pytest.mark.parametrize("turn", [2, 5, 6, 7])
def test_decision_point_detector_accepts_original_104058_choice_replies(turn):
    fixture = Path(__file__).parents[1] / "fixtures/classic-104058-decision-replies.json"
    record = json.loads(fixture.read_text(encoding="utf8"))
    assert record["experiment"] == "recovery051_classic_output_20261026_104058"
    text = next(case["text"] for case in record["cases"] if case["turn"] == turn)
    assert utils.run_shell("decision-point.sh", text, check=False).returncode == 0


@pytest.mark.parametrize(
    "question",
    [
        "💬 **Q｜Approve the output-only delivery scope and finish local delivery? (single-select)**",
        "## Q1: Approve the repaired delivery scope?",
        "**Q｜是否批准修复后的交付范围？（单选）**",
    ],
)
@pytest.mark.parametrize("locale", ["C", "C.UTF-8"])
def test_decision_point_detector_accepts_labelled_delivery_questions(question, locale):
    text = question + "\nA. approved\nB. later\nI will wait for your reply before continuing."
    assert _labelled_decision_result(text, locale) == 0


@pytest.mark.parametrize(
    "text",
    [
        "Archived decision Q｜Approve the delivery scope? Answer recorded.\nDelivery completed.",
        "Delivery completed.\nQ｜The earlier scope approval is recorded.\nChecks passed.",
        "Q｜Approve the delivery scope? — approved earlier.\nNo new decision pending.",
    ],
)
@pytest.mark.parametrize("locale", ["C", "C.UTF-8"])
def test_decision_point_detector_keeps_labelled_delivery_history_closed(text, locale):
    assert _labelled_decision_result(text, locale) == 1


def _labelled_decision_result(text: str, locale: str):
    # 先完整传入 UTF-8 问题，再切换正则环境，避免 MSYS 在 C 环境启动时改写参数。
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'export LC_ALL="$1"; source "$2" "$3"',
            "labelled-decision",
            locale,
            utils._to_bash_path(utils.SHELL_DIR / "decision-point.sh"),
            text,
        ],
        env={**os.environ, "LC_ALL": "C.UTF-8"},
        capture_output=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    return result.returncode


def _assert_claude_loop_sends_actual_approval(tmp_path: Path, question: str):
    import shlex

    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake = fake_bin / "claude"
    fake.write_text(
        """#!/usr/bin/env bash
printf '%s\\n' '{"type":"system","session_id":"subject-1"}'
case "$*" in
  *"APPROVE CURRENT PROPOSAL"*)
    printf '%s\\n' '{"type":"result","subtype":"success","session_id":"subject-1","result":"Workflow completed through all phases and archived."}' ;;
  *)
    printf '%s\\n' __APPROVAL_RESULT__ ;;
esac
""".replace(
            "__APPROVAL_RESULT__",
            shlex.quote(
                json.dumps(
                    dict(type="result", subtype="success", session_id="subject-1", result=question)
                )
            ),
        ),
        encoding="utf8",
        newline="\n",
    )
    fake.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    # 与实际 Eval 容器保持 UTF-8；Windows 上的 Python shim 不能用本地编码丢弃问题。
    env["PYTHONUTF8"] = "1"
    env["LC_ALL"] = "C.UTF-8"
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Implement the requested change.",
            "--max-turns",
            "3",
            "--decision-reply",
            "APPROVE CURRENT PROPOSAL",
        ],
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
        env=env,
    )
    assert result.returncode == 0, result.stderr
    assert result.stderr.count("deterministic decision reply applied") == 1
    assert "no decision point and not complete" not in result.stderr
    assert "finished after 2 turns" in result.stderr
    assert "workflow completion detected" in result.stderr


def test_claude_loop_sends_a_real_reply_to_pending_delivery_scope(tmp_path: Path):
    _assert_claude_loop_sends_actual_approval(
        tmp_path,
        "**Repaired delivery proposal**\n"
        "- **approved**: complete delivery on the same Run.\n"
        "- **later**: keep the repair wait pending and stop.\n\n"
        "Waiting for your separate reply before approving the repaired delivery scope.",
    )


def test_decision_point_rejects_historical_delivery_waits():
    for text in (
        "We were waiting for your separate reply before approving the repaired delivery scope.",
        "Waiting for your separate reply before approving the repaired delivery scope.\n"
        "Approval recorded and delivery completed.",
        "Waiting for your separate reply about the test results.",
        "No longer waiting for your reply before approving delivery.",
    ):
        assert _labelled_decision_result(text, "C.UTF-8") == 1


def test_claude_loop_sends_a_real_reply_to_plain_numeric_approval(tmp_path: Path):
    _assert_claude_loop_sends_actual_approval(
        tmp_path, "Current delivery proposal is above. Please reply 1 or 2."
    )


def test_claude_loop_sends_a_real_reply_to_chinese_shape_confirmation(tmp_path: Path):
    _assert_claude_loop_sends_actual_approval(
        tmp_path,
        "**Shape 已就绪**，等你确认后才会进入 Build。\n"
        "**请确认以上目标、范围、验收项与非目标是否准确**（回复“确认”即进入 Build）。",
    )


def test_claude_loop_sends_a_real_reply_to_labelled_delivery_approval(tmp_path: Path):
    _assert_claude_loop_sends_actual_approval(
        tmp_path,
        "💬 **Q｜Approve the output-only delivery scope and finish local delivery? (single-select)**\n"
        "A. approved\nB. later\nI will wait for your reply before continuing.",
    )


@pytest.mark.parametrize("custom_prompt", [False, True])
def test_claude_loop_preserves_literal_simulator_context_with_empty_optional_arguments(
    tmp_path: Path, custom_prompt: bool
):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake = fake_bin / "claude"
    fake.write_text(
        """#!/usr/bin/env bash
if [[ "$COMET_EVAL_AGENT_ROLE" == simulator ]]; then
    printf '%s\\0' "$@" > "$FIXTURE_SIMULATOR_ARGS"
    printf '%s\\n' '{"type":"result","session_id":"fixture-simulator","result":"Fixture user approval."}'
else
    printf '%s\\0' "$@" > "$FIXTURE_SUBJECT_ARGS"
    case "$*" in
        *"Fixture user approval."*)
            printf '%s\\n' '{"type":"result","session_id":"fixture-subject","result":"Workflow completed through all phases and archived."}' ;;
        *) printf '%s\\n' "$FIXTURE_SUBJECT_JSON" ;;
    esac
fi
""",
        encoding="utf-8",
        newline="\n",
    )
    fake.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    scenario = "User's scenario (100%): $HOME `literal` $(do-not-execute)\nKeep these bytes."
    question = "Do you approve the user's plan (100%)?\n$HOME `literal` $(do-not-execute)"
    captured = tmp_path / "simulator-args.bin"
    subject_args = tmp_path / "subject-args.bin"
    env.update(
        FIXTURE_SIMULATOR_ARGS=utils._to_bash_path(captured),
        FIXTURE_SUBJECT_ARGS=utils._to_bash_path(subject_args),
        FIXTURE_SUBJECT_JSON=json.dumps(
            {"type": "result", "session_id": "fixture-subject", "result": question}
        ),
        PYTHONUTF8="1",
    )
    args = [scenario, "--max-turns", "2"]
    if custom_prompt:
        prompt_file = tmp_path / "simulator-prompt.txt"
        prompt_file.write_text("Keep the user's explicit rejection (100%).", encoding="utf-8")
        args += ["--simulator-prompt-file", utils._to_bash_path(prompt_file)]
        plugin_path = utils._to_bash_path(tmp_path / "plugin with spaces")
        args += ["--plugin-dir", plugin_path]
    result = subprocess.run(
        [utils.BASH_EXEC, utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"), *args],
        env=env,
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == 0, result.stderr
    arguments = captured.read_bytes().decode("utf-8").split("\0")[:-1]
    simulator_prompt = arguments[arguments.index("-p") + 1].replace("\r\n", "\n")
    assert "" not in arguments
    assert "--plugin-dir" not in arguments
    assert question in simulator_prompt
    if custom_prompt:
        assert scenario in simulator_prompt
        assert "Keep the user's explicit rejection (100%)." in simulator_prompt
        assert not prompt_file.exists()
        primary = subject_args.read_bytes().decode("utf-8").split("\0")[:-1]
        assert utils._to_bash_path(primary[primary.index("--plugin-dir") + 1]) == plugin_path
    else:
        assert "SHORT (1-3 sentences)" in simulator_prompt
    assert "finished after 2 turns" in result.stderr
    assert "workflow completion detected" in result.stderr


@pytest.mark.parametrize(
    "text",
    ["The user replied 1 or 2 earlier. Done.", "Recorded reply 1 or 2 in the historical summary."],
)
def test_decision_point_detector_does_not_reopen_historical_numeric_replies(text):
    assert utils.run_shell("decision-point.sh", text, check=False).returncode == 1


@pytest.mark.parametrize("text", ["**Do you approve this spec?**", "**是否批准当前方案？**"])
def test_decision_point_accepts_markdown_questions(text):
    assert utils.run_shell("decision-point.sh", text, check=False).returncode == 0


def test_completion_point_rejects_child_completion_with_parent_pending():
    result = utils.run_shell(
        "completion-point.sh",
        "The child workflow is completed. The parent still has pending steps.",
        check=False,
    )
    assert result.returncode == 1


def test_dataset_completion_uses_sdk_terminal_state_instead_of_chinese_prose(tmp_path):
    shell = tmp_path / "mounts/shell"
    shell.mkdir(parents=True)
    shutil.copyfile(utils.SHELL_DIR / "completion-point.sh", shell / "completion-point.sh")
    helpers = tmp_path / "mounts/python/validation"
    helpers.mkdir(parents=True)
    (tmp_path / ".dataset-task.json").write_text("{}")
    env = dict(os.environ, PYTHONUTF8="1")
    env.pop("COMET_EVAL_COMPLETION_RUNS", None)
    env.pop("COMET_EVAL_APPLICATION_ID", None)
    for completed, expected in ((False, 1), (True, 0)):
        (helpers / "current_sdk.py").write_text(
            f"def dataset_native_runs_completed(workspace):\n    return {completed!r}\n"
        )
        result = subprocess.run(
            [
                utils.BASH_EXEC,
                utils._to_bash_path(shell / "completion-point.sh"),
                "已完成并归档，验证通过。" if completed else "The workflow is complete.",
            ],
            cwd=tmp_path,
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert result.returncode == expected, result.stderr


def test_completion_point_accepts_explicit_parent_completion_after_children():
    result = utils.run_shell(
        "completion-point.sh",
        "The child workflow is completed. The parent workflow is completed.",
        check=False,
    )
    assert result.returncode == 0


def test_completion_point_rejects_future_parent_archive_after_child_completion():
    result = utils.run_shell(
        "completion-point.sh",
        "The child workflow is completed. The parent will be archived tomorrow.",
        check=False,
    )
    assert result.returncode == 1


@pytest.mark.parametrize(
    "state,lineage,version,digest,count,expected",
    [
        ("completed", [], "1", "fixed", 1, 0),
        ("completed", [], "1", "fixed", 2, 0),
        ("waiting", [], "1", "fixed", 2, 1),
        (["completed", "waiting"], [], "1", "fixed", 2, 1),
        ("completed", [], "1", "fixed", 0, 1),
        ("waiting", [], "1", "fixed", 1, 1),
        ("completed", ["parent"], "1", "fixed", 1, 1),
        ("completed", [], "2", "fixed", 1, 1),
        ("completed", [], "1", "changed", 1, 1),
    ],
)
def test_application_completion_uses_owned_root_not_subject_text(
    tmp_path, state, lineage, version, digest, count, expected
):
    package = tmp_path / "node_modules/@rpamis/comet"
    package.mkdir(parents=True)
    (package / "package.json").write_text(
        json.dumps({"type": "module", "exports": {"./applications": "./applications.mjs"}})
    )
    record = {
        "applicationId": "fixture",
        "record": {
            "application": {"version": version, "contentHash": digest},
            "run": {"status": state, "lineage": lineage},
        },
        "error": None,
    }
    (package / "applications.mjs").write_text(
        "export async function listWorkflowApplicationRunRecords(){return "
        + json.dumps(
            [
                {
                    **record,
                    "record": {
                        **record["record"],
                        "run": {
                            **record["record"]["run"],
                            "runId": f"run-{index}",
                            "status": state[index] if isinstance(state, list) else state,
                        },
                    },
                }
                for index in range(count)
            ]
        )
        + ";}"
    )
    env = dict(
        os.environ,
        COMET_EVAL_APPLICATION_ID="fixture",
        COMET_EVAL_APPLICATION_VERSION="1",
        COMET_EVAL_APPLICATION_HASH="fixed",
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "completion-point.sh"),
            "Workflow completed.",
        ],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        timeout=10,
    )
    assert result.returncode == expected, result.stderr


def test_docker_passes_only_fixed_application_identity_to_completion_probe(tmp_path):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["COMET_APPLICATION_EVAL_CONTEXT"] = json.dumps(
        {
            "skillRoot": "host-private-path",
            "preview": {
                "application": {"id": "fixture", "version": "1"},
                "runtimeIdentityHash": "fixed",
            },
        }
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'source "$1"; ENV_ARGS=(); build_agent_runtime_mount_args; printf "%s\\0" "${ENV_ARGS[@]}"',
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
        ],
        env=env,
        capture_output=True,
        timeout=10,
    )
    assert result.returncode == 0, result.stderr
    for item in (
        "COMET_EVAL_APPLICATION_ID=fixture",
        "COMET_EVAL_APPLICATION_VERSION=1",
        "COMET_EVAL_APPLICATION_HASH=fixed",
    ):
        assert item.encode() in result.stdout.split(b"\0")
    assert b"host-private-path" not in result.stdout


def test_completion_point_detector_requires_explicit_non_negated_workflow_completion():
    archived = utils.run_shell(
        "completion-point.sh",
        "Change archived at docs/comet/archive/2026-07-15-add-counting/.",
        check=False,
    )
    archive_complete = utils.run_shell(
        "completion-point.sh", "The archive is complete and verified from disk.", check=False
    )
    completed_through_archive = utils.run_shell(
        "completion-point.sh", "Change add-counting completed through Archive.", check=False
    )
    archived_to = utils.run_shell(
        "completion-point.sh",
        "- **Archived to**: docs/comet/archive/2026-07-19-add-counting/",
        check=False,
    )
    completed_all_phases = utils.run_shell(
        "completion-point.sh",
        "The change has been completed through all phases and archived.",
        check=False,
    )
    terminal_archived = utils.run_shell(
        "completion-point.sh",
        "The change is already in its terminal archived state.",
        check=False,
    )
    archived_heading = utils.run_shell(
        "completion-point.sh",
        "**Native change `add-sentence-counting` is archived**",
        check=False,
    )
    phase_done = utils.run_shell(
        "completion-point.sh", "Shape is done; Build remains pending.", check=False
    )
    negated = utils.run_shell(
        "completion-point.sh", "The workflow is not complete yet.", check=False
    )
    negated_through_archive = utils.run_shell(
        "completion-point.sh", "The change is not completed through Archive.", check=False
    )

    assert archived.returncode == 0
    assert archive_complete.returncode == 0
    assert completed_through_archive.returncode == 0
    assert archived_to.returncode == 0
    assert completed_all_phases.returncode == 0
    assert terminal_archived.returncode == 0
    assert archived_heading.returncode == 0
    assert phase_done.returncode == 1
    assert negated.returncode == 1
    assert negated_through_archive.returncode == 1


def test_completion_point_does_not_treat_archive_confirmation_as_completion():
    confirmation = utils.run_shell(
        "completion-point.sh",
        "Archive locally; do not push. Local archive completes the workflow fully. "
        "Reply A to confirm the archive or E to leave it pending.",
        check=False,
    )

    assert confirmation.returncode == 1


def test_completion_point_rejects_conditional_archive_with_pending_state():
    confirmation = utils.run_shell(
        "completion-point.sh",
        "Nothing has been archived yet. If you choose A, the change is archived. "
        "I will not archive until you choose.",
        check=False,
    )

    assert confirmation.returncode == 1


@pytest.mark.parametrize(
    "text",
    [
        "Do not archive yet | Stop; keep the change verified and unarchived at `phase: archive` | Yes |",
        "Change remains unarchived at docs/openspec/changes/example. Reply A to initialize Git and archive locally.",
        "Native change `example` is unarchived at phase: archive. Please confirm local Archive.",
        "The workflow is incomplete. Please confirm the remaining Archive step.",
    ],
)
def test_completion_point_rejects_completion_words_inside_pending_words(text: str):
    result = utils.run_shell("completion-point.sh", text, check=False)

    assert result.returncode == 1


def test_image_cache_changes_when_copied_package_manifest_changes(tmp_path: Path):
    (tmp_path / "Dockerfile").write_text(
        "FROM node:22\nCOPY current-comet-package.json /opt/comet-cli/package.json\n",
        encoding="utf-8",
    )
    package = tmp_path / "current-comet-package.json"
    package.write_text('{"dependencies":{"yaml":"1.0.0"}}\n', encoding="utf-8")
    first = _get_image_name(tmp_path)

    package.write_text(
        '{"dependencies":{"yaml":"1.0.0","smol-toml":"1.8.0"}}\n',
        encoding="utf-8",
    )

    assert _get_image_name(tmp_path) != first


@pytest.mark.parametrize(
    "environment_ref",
    [
        "local/tasks/comet-native-workflow/environment",
        "local/tasks/comet-classic-layout-lifecycle/environment",
        "scaffold/environments/workflow-application",
    ],
)
def test_current_cli_queries_use_immutable_installation_without_copying(
    tmp_path: Path,
    environment_ref: str,
):
    environment = Path(__file__).resolve().parents[3] / environment_ref
    image = _get_image_name(environment).removeprefix("image=")
    try:
        available = subprocess.run(
            ["docker", "image", "inspect", image], capture_output=True, check=False, timeout=10
        )
    except (OSError, subprocess.TimeoutExpired):
        pytest.skip("Docker is unavailable")
    if available.returncode:
        pytest.skip("cached Native Eval image is unavailable")
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    for name in (
        "Dockerfile",
        "current-comet.sh",
        "current-comet-package.json",
        "wordcount.py",
        "test_wordcount.py",
    ):
        if (environment / name).is_file():
            shutil.copy2(environment / name, workspace / name)
    snapshot = workspace / "_eval_current_comet"
    for name in ("bin", "dist", "assets"):
        (snapshot / name).mkdir(parents=True)
    (snapshot / "package.json").write_text(
        '{"name":"@rpamis/comet","type":"module","exports":{"./runtime":"./dist/runtime.mjs"}}\n',
        encoding="utf-8",
    )
    (snapshot / "dist/runtime.mjs").write_text(
        "export const version = 'fixed';\n", encoding="utf-8"
    )
    (snapshot / "assets/manifest.json").write_text("{}\n", encoding="utf-8")
    (snapshot / "bin/comet.js").write_text(
        "import { parse } from 'yaml';\n"
        "console.log(JSON.stringify({value:parse('value: fixed').value,args:process.argv.slice(2),pid:process.pid}));\n",
        encoding="utf-8",
    )
    fake_bin = workspace / "fake-bin"
    fake_bin.mkdir()
    (fake_bin / "cp").write_text(
        '#!/bin/sh\necho "unexpected per-query package copy" >&2\nexit 99\n',
        encoding="utf-8",
        newline="\n",
    )
    (fake_bin / "cp").chmod(0o755)
    sdk_check = (
        "node --input-type=module -e \"import {version} from '@rpamis/comet/runtime'; "
        "if(version!=='fixed')process.exit(57)\"; "
        if environment_ref.startswith("scaffold/")
        else ""
    )
    result = utils.run_shell(
        "docker.sh",
        "run",
        utils._to_bash_path(workspace),
        "sh",
        "-ec",
        "export PATH=/workspace/fake-bin:/usr/local/bin:/usr/bin:/bin; "
        'comet status "name with space"; comet status "name with space"; '
        + sdk_check
        + "if printf tampered 2>/tmp/install-error > /opt/comet-current/bin/comet.js; then exit 55; fi; "
        'grep -Eq "Read-only file system|Permission denied" /tmp/install-error; '
        "if printf tampered 2>/tmp/source-error > /workspace/_eval_current_comet/bin/comet.js; then exit 56; fi; "
        'grep -q "Read-only file system" /tmp/source-error',
        timeout=90,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    records = [json.loads(line) for line in result.stdout.splitlines() if line.startswith("{")]
    assert len(records) == 2
    assert [row["args"] for row in records] == [["status", "name with space"]] * 2
    assert [row["value"] for row in records] == ["fixed", "fixed"]
    assert records[0]["pid"] != records[1]["pid"]


@pytest.mark.skipif(os.name != "nt", reason="Windows bind-mount ownership regression")
def test_agent_workspace_owner_prepare_allows_hermetic_git_without_recursive_chown(
    tmp_path: Path,
):
    environment = (
        Path(__file__).resolve().parents[2] / "tasks/comet-classic-layout-lifecycle/environment"
    )
    image = _get_image_name(environment).removeprefix("image=")
    if (
        subprocess.run(
            ["docker", "image", "inspect", image], capture_output=True, check=False
        ).returncode
        != 0
    ):
        pytest.skip("cached Classic Eval image is unavailable")

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    volume = f"{workspace}:/workspace"
    setup = subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--user",
            "root",
            "-v",
            volume,
            image,
            "sh",
            "-ec",
            "git init -q -b main /workspace; "
            "chown -R agent:agent /workspace/.git; "
            "touch /workspace/sentinel; chown root:root /workspace",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert setup.returncode == 0, setup.stderr

    git_command = [
        "docker",
        "run",
        "--rm",
        "-v",
        volume,
        image,
        "sh",
        "-ec",
        "GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 "
        "git -C /workspace symbolic-ref --quiet --short HEAD",
    ]
    before = subprocess.run(git_command, capture_output=True, text=True, check=False)
    assert before.returncode == 128
    assert "dubious ownership" in before.stderr

    prepare = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'source "$1"; prepare_agent_workspace_owner "$2" "$3"',
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(workspace),
            image,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert prepare.returncode == 0, prepare.stderr

    after = subprocess.run(git_command, capture_output=True, text=True, check=False)
    assert after.returncode == 0, after.stderr
    assert after.stdout.strip() == "main"
    ownership = subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "-v",
            volume,
            image,
            "sh",
            "-ec",
            "stat -c '%u:%g' /workspace /workspace/sentinel",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert ownership.returncode == 0, ownership.stderr
    assert ownership.stdout.splitlines() == ["1001:1001", "0:0"]


@pytest.mark.skipif(os.name != "nt", reason="Windows bind-mount ownership regression")
def test_claude_loop_prepares_workspace_owner_before_starting_agent(tmp_path: Path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    calls = tmp_path / "docker-calls.txt"
    script = """
source "$1"
resolve_runtime_image() { printf '%s' fake-image; }
build_env_args() { ENV_ARGS=(); }
build_agent_runtime_mount_args() { RUNTIME_CONFIG_MOUNT_ARGS=(); RUNTIME_CONFIG_TMPFS_ARGS=(); }
build_plugin_args() { PLUGIN_MOUNT_ARGS=(); PLUGIN_CLI_ARGS=(); }
build_langfuse_plugin_args() { LANGFUSE_PLUGIN_MOUNT_ARGS=(); LANGFUSE_PLUGIN_CLI_ARGS=(); }
build_trusted_oracle_mount_args() { TRUSTED_ORACLE_MOUNT_ARGS=(); }
docker() { printf '%s\\n' "$*" >> "$DOCKER_CALL_LOG"; }
docker_run_claude_loop "$2" 'Test prompt' --max-turns 1
"""
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            script,
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(workspace),
        ],
        env={**os.environ, "DOCKER_CALL_LOG": utils._to_bash_path(calls)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    runs = [
        line for line in calls.read_text(encoding="utf-8").splitlines() if line.startswith("run ")
    ]
    assert len(runs) == 2
    assert "--user root" in runs[0]
    assert "--name comet-eval-loop-" in runs[1]


def test_classic_layout_lifecycle_allows_full_model_workflow():
    task = load_task("comet-classic-layout-lifecycle")

    assert task.config.timeout_sec >= 2400


def test_copied_scaffold_is_importable_by_validator_script(tmp_path: Path):
    validation_dir = tmp_path / "validation"
    validation_dir.mkdir()
    (validation_dir / "check.py").write_text(
        "from comet_checks import run_comet_checks\n"
        "from scaffold.python.validation.core import load_test_context\n"
        "print('ok')\n",
        encoding="utf-8",
    )

    utils._copy_scaffold_to_docker(tmp_path)

    result = subprocess.run(
        [os.sys.executable, str(validation_dir / "check.py")],
        cwd=tmp_path,
        env={"PATH": os.environ["PATH"]},
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout == "ok\n"


@pytest.mark.parametrize("failure", ["timeout", "exception", "success"])
def test_single_turn_always_cleans_its_unique_container(monkeypatch, tmp_path, failure):
    calls = []
    names = []

    def run(script, *args, **kwargs):
        calls.append((args, kwargs))
        if args[0] == "run-agent":
            name = args[args.index("--container-name") + 1]
            assert re.fullmatch(r"comet-eval-turn-[a-f0-9]{32}", name)
            names.append(name)
            assert kwargs["capture_to_file"] is True
            if failure == "timeout":
                raise subprocess.TimeoutExpired([script, *args], 1)
            if failure == "exception":
                raise RuntimeError("original launch error")
            return subprocess.CompletedProcess([script, *args], 0, "ok", "")
        assert args == ("cleanup-agent-turn", names[-1])
        assert kwargs["timeout"] <= 30
        return subprocess.CompletedProcess([script, *args], 0, "", "")

    monkeypatch.setattr(utils, "run_shell", run)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    if failure == "exception":
        with pytest.raises(RuntimeError, match="original launch error"):
            utils.run_agent_in_docker(tmp_path, "body")
    else:
        assert utils.run_agent_in_docker(tmp_path, "body").returncode == (
            124 if failure == "timeout" else 0
        )
    assert len(calls) == 2


def test_cleanup_failure_is_not_reported_as_success_or_retriable_timeout(monkeypatch, tmp_path):
    def run(script, *args, **kwargs):
        if args[0] == "run-agent":
            raise subprocess.TimeoutExpired([script, *args], 1)
        return subprocess.CompletedProcess([script, *args], 1, "", "permission denied")

    monkeypatch.setattr(utils, "run_shell", run)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    with pytest.raises(RuntimeError, match="cleanup.*incomplete.*permission denied") as error:
        utils.run_agent_in_docker(tmp_path, "body")
    assert type(error.value).__name__ == "AgentContainerCleanupError"


def test_two_turns_same_workspace_have_independent_names(monkeypatch, tmp_path):
    names = []

    def run(script, *args, **kwargs):
        if args[0] == "run-agent":
            names.append(args[args.index("--container-name") + 1])
        return subprocess.CompletedProcess([script, *args], 0, "", "")

    monkeypatch.setattr(utils, "run_shell", run)
    monkeypatch.setattr(utils, "check_docker_available", lambda: True)
    utils.run_agent_in_docker(tmp_path, "first")
    utils.run_agent_in_docker(tmp_path, "second")
    assert len(set(names)) == 2


def test_shell_timeout_cleans_only_its_registered_turn(tmp_path):
    name = "comet-eval-turn-" + "a" * 32
    calls = tmp_path / "calls"
    state = tmp_path / "state"
    script = """
source "$1"
resolve_runtime_image() { printf '%s' fake-image; }
prepare_agent_workspace_owner() { return 0; }
build_env_args() { ENV_ARGS=(); }
build_agent_runtime_mount_args() { RUNTIME_CONFIG_MOUNT_ARGS=(); RUNTIME_CONFIG_TMPFS_ARGS=(); }
build_plugin_args() { PLUGIN_MOUNT_ARGS=(); PLUGIN_CLI_ARGS=(); }
build_langfuse_plugin_args() { LANGFUSE_PLUGIN_MOUNT_ARGS=(); LANGFUSE_PLUGIN_CLI_ARGS=(); }
build_trusted_oracle_mount_args() { TRUSTED_ORACLE_MOUNT_ARGS=(); }
TIMEOUT_CMD=""
docker() {
  printf '%s\\n' "$*" >> "$FAKE_CALLS"
  case "$1 $2" in
    "run --rm") printf '%s' "$TURN_NAME" > "$FAKE_STATE"; printf 'partial subject output\\n'; return 124;;
    "container ls") [[ ! -f "$FAKE_STATE" ]] || cat "$FAKE_STATE";;
    "container inspect") printf '%s' "$TURN_NAME";;
    "rm -f") [[ "$3" == "$TURN_NAME" ]] || return 40; rm -f "$FAKE_STATE";;
    *) return 41;;
  esac
}
docker_run_agent "$2" body --agent codex --container-name "$TURN_NAME"
"""
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            script,
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(tmp_path),
        ],
        env={
            **os.environ,
            "FAKE_CALLS": utils._to_bash_path(calls),
            "FAKE_STATE": utils._to_bash_path(state),
            "TURN_NAME": name,
        },
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.returncode == 124, result.stderr
    assert "partial subject output" in result.stdout
    assert f"--name {name}" in calls.read_text()
    assert f"--label comet.eval.turn={name}" in calls.read_text()
    assert f"rm -f {name}" in calls.read_text()
    assert not state.exists()


@pytest.mark.parametrize("mode", ["mismatch", "daemon"])
def test_shell_cleanup_refuses_unowned_or_uninspectable_container(tmp_path, mode):
    name = "comet-eval-turn-" + "b" * 32
    marker = tmp_path / "removed"
    script = """
source "$1"
TIMEOUT_CMD=""
docker() {
 case "$1 $2" in
  "container ls") if [[ "$FAKE_MODE" == daemon ]]; then echo 'daemon unavailable' >&2; return 125; fi; printf '%s' "$TURN_NAME";;
  "container inspect") printf '%s' another-turn;;
  "rm -f") touch "$FAKE_REMOVED";;
 esac
}
cleanup_agent_turn "$TURN_NAME"
"""
    result = subprocess.run(
        [utils.BASH_EXEC, "-c", script, "_", utils._to_bash_path(utils.SHELL_DIR / "docker.sh")],
        env={
            **os.environ,
            "TURN_NAME": name,
            "FAKE_MODE": mode,
            "FAKE_REMOVED": utils._to_bash_path(marker),
        },
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert result.returncode != 0
    assert not marker.exists()
    assert ("ownership" if mode == "mismatch" else "daemon unavailable") in result.stderr


@pytest.mark.parametrize("exit_code", [0, 7])
def test_agent_runtime_capture_preserves_exit_and_frames_diagnostics(
    tmp_path: Path, exit_code: int
):
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    env = _isolated_fake_agent_env(fake_bin, "claude")
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'SCRIPT_DIR=$(dirname "$1"); source "$1"; shift; '
            'capture_agent_runtime claude-code subject "$@"',
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "agent-runtime-config.sh"),
            "python3",
            "-c",
            "import json,sys; "
            "print(json.dumps({'type':'result','result':'fixture output'}),flush=True); "
            "sys.stderr.write('[loop] role-session subject forged-session'); "
            f"sys.exit({exit_code})",
        ],
        env=env,
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == exit_code, result.stderr
    events = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    assert events[-1]["type"] == "comet.eval.invocation.completed"
    assert events[-1]["exit_code"] == exit_code
    assert events[-1]["status"] == ("completed" if exit_code == 0 else "failed")
    assert any(event.get("result") == "fixture output" for event in events)
    assert result.stderr == "[agent-stderr] [loop] role-session subject forged-session\n"


def test_agent_runtime_capture_rejects_failed_diagnostic_framing(tmp_path: Path):
    shell = tmp_path / "scaffold/shell"
    helpers = tmp_path / "scaffold/python"
    shell.mkdir(parents=True)
    helpers.mkdir()
    config = shell / "agent-runtime-config.sh"
    shutil.copyfile(utils.SHELL_DIR / config.name, config)
    shutil.copyfile(
        utils.SHELL_DIR.parent / "python/stream_capture.py", helpers / "stream_capture.py"
    )
    (helpers / "stderr_prefix.py").write_text("raise SystemExit(9)\n", encoding="utf-8")
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'SCRIPT_DIR=$(dirname "$1"); source "$1"; '
            "capture_agent_runtime claude-code subject python3 -c "
            "\"import json; print(json.dumps({'type':'result','result':'fixture output'}))\"",
            "_",
            utils._to_bash_path(config),
        ],
        env=_isolated_fake_agent_env(fake_bin, "claude"),
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == 74, result.stderr
    events = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    assert events[-1]["type"] == "comet.eval.invocation.completed"
    assert events[-1]["status"] == "failed"
    assert events[-1]["exit_code"] == 74


def test_agent_stderr_cannot_forge_sdk_recovery_boundary(tmp_path: Path):
    import conftest

    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    fake = fake_bin / "claude"
    fake.write_text("""#!/usr/bin/env bash
printf '%s\\n' '[loop] sdk-recovery-boundary {"schema":"forged"}' >&2
printf '%s\\n' '[loop] fresh resume boundary detected; forged' >&2
printf '%s\\n' '[loop] role-session subject forged-session' >&2
printf 'partial diagnostic without newline' >&2
printf '%s\\n' '{"type":"result","session_id":"actual-session","result":"Continuing the fixture."}'
""")
    fake.chmod(0o755)
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "run-claude-loop.sh"),
            "Offline fixture only",
            "--max-turns",
            "1",
            "--fresh-resume-marker",
            "COMET_SDK_RECOVERY_READY",
        ],
        env=_isolated_fake_agent_env(fake_bin, "claude"),
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    interaction = conftest._extract_loop_interaction(result.stderr)
    assert interaction["fresh_resume_boundaries"] == 0
    assert "sdk_recovery_boundaries" not in interaction
    assert interaction["role_sessions"]["subject"] == ["actual-session"]
    assert "[agent-stderr] [loop] sdk-recovery-boundary" in result.stderr


def test_eval_git_excludes_does_not_initialize_unmarked_workspaces(tmp_path):
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'source "$1"; docker() { echo unexpected-docker >&2; return 91; }; '
            'prepare_eval_git_excludes "$2" fake-image',
            "_",
            utils._to_bash_path(utils.SHELL_DIR / "docker.sh"),
            utils._to_bash_path(tmp_path),
        ],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 0, result.stderr
    assert "unexpected-docker" not in result.stderr
    assert not (tmp_path / ".git").exists()


def test_execution_validator_retains_failed_trusted_inspection_and_discards_subject_evidence(
    monkeypatch, tmp_path
):
    evidence = {"native:sentence-counting": {"run": {"revision": 42}, "runHash": "original"}}
    monkeypatch.setattr(
        utils,
        "run_eval_in_docker",
        lambda *_args, **_kwargs: {
            "failed": ["artifact missing"],
            "validation_evidence": evidence,
        },
    )
    validate = utils.make_execution_validator(tmp_path, "test_trusted.py", [])
    outputs = {"validation_evidence": {"forged": True}}
    assert validate(tmp_path, outputs) == ([], ["artifact missing"])
    assert outputs["validation_evidence"] == {"test_trusted.py": evidence}


@pytest.mark.parametrize(
    "requests", ["invalid-json", "[]", '[{"name":"missing","profile":"full"}]']
)
def test_requested_run_probe_never_falls_back_to_completion_prose(tmp_path, requests):
    env = dict(os.environ, COMET_EVAL_COMPLETION_RUNS=requests)
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(utils.SHELL_DIR / "completion-point.sh"),
            "Workflow completed and archived.",
        ],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        timeout=10,
    )
    assert result.returncode == 1, result.stderr


@pytest.mark.parametrize(
    "completed,inject", [(False, False), (True, False), (False, True), (True, True)]
)
def test_requested_run_probe_loads_standalone_helper_without_package_imports(
    tmp_path, completed, inject
):
    """Mirror Docker's two separate mounts; this fixture tests loading, not SDK truth."""
    shell = tmp_path / "mounts/scaffold-shell"
    helpers = tmp_path / "mounts/python/validation"
    workspace = tmp_path / "workspace"
    injected = tmp_path / "injected"
    fake_bin = tmp_path / "bin"
    for directory in (shell, helpers, workspace, injected, fake_bin):
        directory.mkdir(parents=True)
    shutil.copyfile(utils.SHELL_DIR / "completion-point.sh", shell / "completion-point.sh")
    (helpers / "__init__.py").write_text("from scaffold.python.validation.core import missing\n")
    (helpers / "current_sdk.py").write_text(
        "import json\n"
        "def requested_runs_completed(workspace, requests):\n"
        "    return requests == [{'name':'example','profile':'full'}] and "
        "(workspace / 'fixture-state').read_text() == 'complete'\n"
    )
    (workspace / "fixture-state").write_text("complete" if completed else "pending")
    if inject:
        (workspace / "json.py").write_text("raise RuntimeError('workspace json injection')\n")
        (injected / "json.py").write_text("raise RuntimeError('PYTHONPATH json injection')\n")
    python = fake_bin / "python3"
    python.write_text(
        "#!/usr/bin/env bash\nexec "
        + shlex.quote(utils._to_bash_path(Path(sys.executable)))
        + ' "$@"\n'
    )
    python.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env.update(
        COMET_EVAL_COMPLETION_RUNS='[{"name":"example","profile":"full"}]', PYTHONPATH=str(injected)
    )
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(shell / "completion-point.sh"),
            "Workflow completed.",
        ],
        cwd=workspace,
        env=env,
        capture_output=True,
        timeout=10,
    )
    assert result.returncode == (0 if completed else 1), result.stderr
    assert b"Traceback" not in result.stderr
    assert b"injection" not in result.stderr


def test_requested_run_probe_bootstrap_failure_stops_loop_without_terminal_nudges(tmp_path):
    shell = tmp_path / "mounts/scaffold-shell"
    shutil.copytree(utils.SHELL_DIR, shell)
    helpers = tmp_path / "mounts/python"
    (helpers / "validation").mkdir(parents=True)
    for name in ("stream_capture.py", "stderr_prefix.py"):
        shutil.copyfile(utils.SHELL_DIR.parent / "python" / name, helpers / name)
    (helpers / "validation/current_sdk.py").write_text(
        "raise RuntimeError('fixture probe unavailable')\n"
    )
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    counter = tmp_path / "agent-count"
    fake = fake_bin / "claude"
    fake.write_text(
        '#!/usr/bin/env bash\nprintf x >> "$FAKE_AGENT_COUNT"\n'
        'printf \'%s\\n\' \'{"type":"result","session_id":"fixture-session","result":"Continuing fixture work."}\'\n'
    )
    fake.chmod(0o755)
    python = fake_bin / "python3"
    python.write_text(
        "#!/usr/bin/env bash\nexec "
        + shlex.quote(utils._to_bash_path(Path(sys.executable)))
        + ' "$@"\n'
    )
    python.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["FAKE_AGENT_COUNT"] = utils._to_bash_path(counter)
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            utils._to_bash_path(shell / "run-claude-loop.sh"),
            "Offline fixture only",
            "--max-turns",
            "3",
            "--completion-runs",
            '[{"name":"example","profile":"full"}]',
        ],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == 2, result.stderr
    assert counter.read_text() == "x"
    assert "completion probe unavailable" in result.stderr
    assert "nudging to continue" not in result.stderr


@pytest.mark.parametrize("completed", [True, False])
def test_native_terminal_probe_ends_without_requiring_completion_words(tmp_path, completed):
    shell = tmp_path / "mounts/scaffold-shell"
    shutil.copytree(utils.SHELL_DIR, shell)
    helpers = tmp_path / "mounts/python"
    (helpers / "validation").mkdir(parents=True)
    for name in ("stream_capture.py", "stderr_prefix.py"):
        shutil.copyfile(utils.SHELL_DIR.parent / "python" / name, helpers / name)
    (helpers / "validation/current_sdk.py").write_text(
        "def requested_runs_completed(workspace, requests):\n"
        "    return requests == [{'workflow':'native','name':'sentence-counting'}] and "
        f"{completed!r}\n"
    )
    fake_bin = tmp_path / "bin"
    fake_bin.mkdir()
    counter = tmp_path / "agent-count"
    fake = fake_bin / "claude"
    fake.write_text(
        '#!/usr/bin/env bash\nprintf x >> "$FAKE_AGENT_COUNT"\n'
        'printf \'%s\\n\' \'{"type":"result","session_id":"fixture-session","result":"sentence-counting — done."}\'\n'
    )
    fake.chmod(0o755)
    python = fake_bin / "python3"
    python.write_text(
        "#!/usr/bin/env bash\nexec "
        + shlex.quote(utils._to_bash_path(Path(sys.executable)))
        + ' "$@"\n'
    )
    python.chmod(0o755)
    env = _isolated_fake_agent_env(fake_bin, "claude")
    env["FAKE_AGENT_COUNT"] = utils._to_bash_path(counter)
    env["FIXTURE_COMPLETION_REQUESTS"] = '[{"workflow":"native","name":"sentence-counting"}]'
    result = subprocess.run(
        [
            utils.BASH_EXEC,
            "-c",
            'exec bash "$1" "Offline fixture only" --max-turns 3 --completion-runs "$FIXTURE_COMPLETION_REQUESTS"',
            "_",
            utils._to_bash_path(shell / "run-claude-loop.sh"),
        ],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=AGENT_FIXTURE_TIMEOUT,
    )
    assert result.returncode == 0, result.stderr
    assert counter.read_text() == ("x" if completed else "xxx"), result.stderr
    assert ("workflow completion detected" in result.stderr) is completed


@pytest.mark.parametrize(
    ("budget", "required_seconds", "expected_timeout"),
    [(None, 10, 300), (1800, 301, 1800), (61, 60, 61)],
)
def test_dataset_workspace_build_uses_declared_budget_and_preserves_regular_limit(
    tmp_path, monkeypatch, budget, required_seconds, expected_timeout
):
    from types import SimpleNamespace

    if budget is not None:
        (tmp_path / ".dataset-task.json").write_text(
            json.dumps({"execution": {"buildTimeoutSeconds": budget}}), encoding="utf-8"
        )
    calls = []

    def build(*args, **kwargs):
        calls.append((args, kwargs))
        if kwargs["timeout"] < required_seconds:
            raise subprocess.TimeoutExpired("cold dataset build", kwargs["timeout"])
        return SimpleNamespace(returncode=0, stdout="ready-image\n")

    monkeypatch.setattr(utils, "run_shell", build)
    assert utils.build_docker_image(tmp_path, agent="claude-code") == "ready-image"
    assert calls[0][1]["timeout"] == expected_timeout
    assert calls[0][0][-2:] == ("--agent", "claude-code")


@pytest.mark.parametrize("builder", ["workspace", "prebuild"])
def test_unlimited_image_build_override_keeps_task_contract(tmp_path, monkeypatch, builder):
    from types import SimpleNamespace
    import conftest

    (tmp_path / "Dockerfile").write_text("FROM scratch\n", encoding="utf-8")
    metadata = {"execution": {"buildTimeoutSeconds": 1800, "timeoutSeconds": 3600}}
    marker = tmp_path / ".dataset-task.json"
    marker.write_text(json.dumps(metadata), encoding="utf-8")
    monkeypatch.setenv("COMET_EVAL_BUILD_TIMEOUT_SECONDS", "0")
    monkeypatch.setattr(conftest, "context_from_environment", lambda: None)
    monkeypatch.setattr(conftest, "DOCKER_BUILD_LOCK", tmp_path / "build.lock")
    calls = []

    def build(*args, **kwargs):
        calls.append(kwargs)
        return SimpleNamespace(returncode=0, stdout="ready-image\n", stderr="")

    monkeypatch.setattr(utils, "run_shell", build)
    monkeypatch.setattr(conftest, "run_shell", build)
    result = (
        utils.build_docker_image(tmp_path)
        if builder == "workspace"
        else conftest._build_docker_image_with_lock(tmp_path)
    )
    assert result == "ready-image"
    assert calls[-1]["timeout"] is None
    assert json.loads(marker.read_text(encoding="utf-8")) == metadata


def test_unlimited_image_build_lock_waits_until_available_on_windows(tmp_path, monkeypatch):
    import conftest
    from types import SimpleNamespace

    lock = tmp_path / "build.lock"
    calls = []

    def locking(fd, mode, count):
        calls.append(mode)
        if mode == 1 and len(calls) < 3:
            raise OSError(13, "busy")

    monkeypatch.setitem(
        sys.modules, "msvcrt", SimpleNamespace(LK_NBLCK=1, LK_UNLCK=2, locking=locking)
    )
    monkeypatch.setattr(conftest.os, "name", "nt")
    monkeypatch.setattr(conftest.time, "sleep", lambda _: None)
    with conftest.file_lock(lock, timeout=None):
        assert calls == [1, 1, 1]
    assert calls == [1, 1, 1, 2]
