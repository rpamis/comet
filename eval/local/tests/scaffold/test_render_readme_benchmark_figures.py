"""Render the two README charts from a local report without contacting a model."""

import struct
import sys
from pathlib import Path
from xml.etree import ElementTree

import pytest

from local.scripts import render_readme_benchmark_figures as figures


@pytest.fixture
def chart_args(tmp_path: Path, monkeypatch):
    report = tmp_path / "comparison_report.md"
    report.write_text(
        """## pass@k / pass^k
| Metric | Treatment | pass@5 | pass^5 |
| --- | --- | --- | --- |
| overall | CONTROL | 0.95 | / |

| Dimension | CONTROL | COMET_FULL_040_BETA | COMET_FULL_039 | Δ (workflow−baseline) |
| --- | --- | --- | --- | --- |
| main_flow | / | 0.85 | 0.35 | +0.50 |
| Foo & <Bar> | / | 0.60 | 0.55 | +0.05 |
## LLM-judge overlay
| Dimension | Treatment | Judge |
| --- | --- | --- |
| main_flow | CONTROL | 0.42 |
""",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        sys, "argv", ["figures", "--report", str(report), "--output-dir", str(tmp_path)]
    )


def test_render_readme_charts(chart_args, monkeypatch):
    labels = {}

    def capture(output, svg):
        labels[output.name] = set(ElementTree.fromstring(svg).itertext())

    monkeypatch.setattr(figures, "write_png", capture)
    figures.main()
    assert {"0.95", "N/A", "pass@5", "pass^5"} <= labels["comet-eval-pass5.png"]
    assert {"Foo & <Bar>", "Main flow", "+0.50", "0.42", "0.0"} <= labels[
        "comet-eval-rubric-core.png"
    ]


def test_render_readme_pngs(chart_args, tmp_path: Path):
    pytest.importorskip("resvg_py", reason="PNG rendering requires uv sync --extra dev")
    figures.main()
    for name, size in [("pass5", (3493, 1241)), ("rubric-core", (4069, 2368))]:
        png = (tmp_path / f"comet-eval-{name}.png").read_bytes()
        assert png.startswith(b"\x89PNG\r\n\x1a\n")
        assert struct.unpack(">II", png[16:24]) == size
