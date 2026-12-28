"""Render the two README charts from a local report without contacting a model."""

import struct
import sys
from pathlib import Path
from xml.etree import ElementTree

from local.scripts import render_readme_benchmark_figures as figures


def test_render_readme_charts(tmp_path: Path, monkeypatch):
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
    labels = []
    render = figures.svg_to_bytes

    def capture(*, svg_string):
        labels.append(set(ElementTree.fromstring(svg_string).itertext()))
        return render(svg_string=svg_string)

    monkeypatch.setattr(figures, "svg_to_bytes", capture)
    monkeypatch.setattr(
        sys, "argv", ["figures", "--report", str(report), "--output-dir", str(tmp_path)]
    )
    figures.main()
    assert {"0.95", "N/A", "pass@5", "pass^5"} <= labels[0]
    assert {"Foo & <Bar>", "Main flow", "+0.50", "0.42", "0.0"} <= labels[1]
    for name, size in [("pass5", (3493, 1241)), ("rubric-core", (4069, 2368))]:
        png = (tmp_path / f"comet-eval-{name}.png").read_bytes()
        assert png.startswith(b"\x89PNG\r\n\x1a\n")
        assert struct.unpack(">II", png[16:24]) == size
