"""Render README benchmark figures from a baseline comparison report."""

from __future__ import annotations

import argparse
import math
import re
from pathlib import Path
from xml.sax.saxutils import escape

DEFAULT_EXPERIMENT = "combined_comet_workflow_full_k5_20260705_v4_extra_rounds"
REPO_ROOT = Path(__file__).resolve().parents[3]

DEFAULT_REPORT = (
    REPO_ROOT
    / "eval"
    / "langsmith"
    / "logs"
    / "experiments"
    / DEFAULT_EXPERIMENT
    / "comparison_report.md"
)
DEFAULT_OUTPUT_DIR = REPO_ROOT / "img"

TREATMENT_LABELS = {
    "CONTROL": "No Comet",
    "COMET_FULL_040_BETA": "Comet 0.4.0",
    "COMET_FULL_039": "Comet 0.3.9",
}
TREATMENT_ORDER = ["CONTROL", "COMET_FULL_040_BETA", "COMET_FULL_039"]
COLORS = {
    "CONTROL": "#667085",
    "COMET_FULL_040_BETA": "#0072B2",
    "COMET_FULL_039": "#d55e00",
}
DIMENSION_LABELS = {
    "Overall": "Overall weighted",
    "main_flow": "Main flow",
    "gate_guard": "Gate guard",
    "skill_invocation": "Skill invocation",
    "spec_drift": "Spec drift",
    "business_completion": "Business completion",
    "workflow_completion": "Workflow completion",
    "efficiency": "Efficiency",
    "decision_point_compliance": "Decision points",
    "artifact_quality": "Artifact quality",
    "recovery_resilience": "Recovery resilience",
}


def main() -> None:
    args = parse_args()
    report_path = args.report.resolve()
    output_dir = args.output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    report_text = report_path.read_text(encoding="utf-8")
    pass_rows = parse_markdown_table(report_text, "## pass@k / pass^k")
    rubric_rows = parse_rubric_scores(report_text)
    judge_rows = parse_markdown_table(report_text, "## LLM-judge overlay")

    pass_path = output_dir / "comet-eval-pass5.png"
    rubric_path = output_dir / "comet-eval-rubric-core.png"
    render_pass5_figure(pass_rows, pass_path)
    render_rubric_figure(rubric_rows, judge_rows, rubric_path)

    print(pass_path)
    print(rubric_path)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    return parser.parse_args()


def parse_markdown_table(text: str, heading: str) -> list[dict[str, str]]:
    lines = text.splitlines()
    start = next((idx for idx, line in enumerate(lines) if line.startswith(heading)), None)
    if start is None:
        raise ValueError(f"Missing report heading: {heading}")

    table_lines: list[str] = []
    for line in lines[start + 1 :]:
        if line.startswith("|"):
            table_lines.append(line)
        elif table_lines:
            break

    if len(table_lines) < 3:
        raise ValueError(f"Missing markdown table after heading: {heading}")

    return parse_table_lines(table_lines)


def parse_table_lines(table_lines: list[str]) -> list[dict[str, str]]:
    headers = [cell.strip() for cell in table_lines[0].strip("|").split("|")]
    rows: list[dict[str, str]] = []
    for line in table_lines[2:]:
        values = [cell.strip() for cell in line.strip("|").split("|")]
        if len(values) != len(headers):
            continue
        rows.append(dict(zip(headers, values)))
    return rows


def parse_rubric_scores(text: str) -> list[dict[str, str]]:
    lines = text.splitlines()
    header_index = next(
        (
            idx
            for idx, line in enumerate(lines)
            if line.startswith("| Dimension | CONTROL | COMET_FULL_040_BETA |")
        ),
        None,
    )
    if header_index is None:
        raise ValueError("Missing rubric score table")

    table_lines: list[str] = []
    for line in lines[header_index:]:
        if line.startswith("|"):
            table_lines.append(line)
        elif table_lines and not line.strip():
            continue
        elif table_lines:
            break
    rows = parse_table_lines(table_lines)
    for row in rows:
        row["Dimension"] = row["Dimension"].replace("*", "").strip()
    return rows


def parse_float(value: str) -> float:
    value = value.strip()
    if value in {"/", "—", "-", ""}:
        return math.nan
    match = re.match(r"([-+]?\d+(?:\.\d+)?)", value)
    if not match:
        return math.nan
    return float(match.group(1))


def parse_pass_fraction(value: str) -> float:
    if value.strip() in {"/", "—", "-", ""}:
        return math.nan
    if "/" not in value:
        return math.nan
    passed, total = value.split("/", 1)
    total_value = float(total)
    if total_value == 0:
        return math.nan
    return float(passed) / total_value


def value_for(
    rows: list[dict[str, str]],
    metric: str,
    treatment: str,
    column: str,
    *,
    fraction: bool = False,
) -> float:
    for row in rows:
        if row.get("Metric") == metric and row.get("Treatment") == treatment:
            return parse_pass_fraction(row[column]) if fraction else parse_float(row[column])
    return math.nan


def judge_value(rows: list[dict[str, str]], dimension: str, treatment: str) -> float:
    for row in rows:
        if row.get("Dimension") == dimension and row.get("Treatment") == treatment:
            return parse_float(row.get("Judge", ""))
    return math.nan


def text(
    x: float,
    y: float,
    label: str,
    size: int = 15,
    *,
    anchor: str = "middle",
    color: str = "#101828",
    bold: bool = False,
) -> str:
    weight = "bold" if bold else "normal"
    return (
        f'<text x="{x}" y="{y}" font-size="{size}" text-anchor="{anchor}" '
        f'fill="{color}" font-weight="{weight}">{escape(label)}</text>'
    )


def save_figure(output: Path, elements: list[str], width: int, height: int) -> None:
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width / 3} {height / 3}" '
        'font-family="DejaVu Sans, Arial, Liberation Sans, sans-serif">'
        '<rect width="100%" height="100%" fill="white"/>' + "".join(elements) + "</svg>"
    )
    write_png(output, svg)


def write_png(output: Path, svg: str) -> None:
    try:
        from resvg_py import svg_to_bytes
    except ModuleNotFoundError as error:
        if error.name != "resvg_py":
            raise
        raise SystemExit("Run uv sync --extra dev in eval/ to render PNG figures.") from error
    output.write_bytes(svg_to_bytes(svg_string=svg))


def pass_color(value: float) -> str:
    if not math.isfinite(value):
        return "#f2f4f7"
    palette = [(248, 251, 255), (216, 236, 255), (140, 200, 255), (45, 156, 255), (0, 114, 206)]
    position = min(1, max(0, value)) * (len(palette) - 1)
    index = min(int(position), len(palette) - 2)
    return "#" + "".join(
        f"{round(a + (b - a) * (position - index)):02x}"
        for a, b in zip(palette[index], palette[index + 1])
    )


def render_pass5_figure(rows: list[dict[str, str]], output: Path) -> None:
    elements = [
        text(
            155,
            32,
            "Pass@5 saturates; pass^5 exposes strict-reliability gaps",
            19,
            anchor="start",
            bold=True,
        )
    ]
    columns = [
        (metric, score)
        for score in ("pass@5", "pass^5")
        for metric in ("overall", "business", "workflow")
    ]
    for column, (metric, score) in enumerate(columns):
        x = 155 + column * 166
        elements.extend([text(x + 83, 340, metric.title()), text(x + 83, 360, score)])
        for row, treatment in enumerate(TREATMENT_ORDER):
            y = 52 + row * 89
            value = value_for(rows, metric, treatment, score)
            label = f"{value:.2f}" if math.isfinite(value) else "N/A"
            elements.append(
                f'<rect x="{x}" y="{y}" width="166" height="89" fill="{pass_color(value)}"/>'
            )
            elements.append(
                text(
                    x + 83,
                    y + 50,
                    label,
                    17,
                    bold=True,
                    color="white" if value >= 0.75 else "#101828",
                )
            )
    for row, treatment in enumerate(TREATMENT_ORDER):
        elements.append(text(143, 102 + row * 89, TREATMENT_LABELS[treatment], anchor="end"))
    elements.append('<path d="M653 52V319" stroke="white" stroke-width="4"/>')
    elements.append(
        text(
            14,
            398,
            "Source: 16 Comet workflow tasks x 3 treatments x 5 samples. "
            "pass@5 is a capability ceiling; pass^5 requires all five samples to pass.",
            13,
            anchor="start",
            color="#667085",
        )
    )
    save_figure(output, elements, 3493, 1241)


def marker(x: float, y: float, treatment: str, *, judge: bool = False) -> str:
    color = COLORS[treatment]
    if judge:
        return (
            f'<path d="M{x} {y - 7}l7 7-7 7-7-7z" fill="white" stroke="{color}" stroke-width="2"/>'
        )
    if treatment == "COMET_FULL_039":
        return (
            f'<rect x="{x - 6}" y="{y - 6}" width="12" height="12" fill="{color}" stroke="white"/>'
        )
    return f'<circle cx="{x}" cy="{y}" r="7" fill="{color}" stroke="white"/>'


def render_rubric_figure(
    rubric_rows: list[dict[str, str]],
    judge_rows: list[dict[str, str]],
    output: Path,
) -> None:
    def delta(row: dict[str, str]) -> float:
        return parse_float(row.get("Δ (workflow−baseline)", ""))

    scores = [parse_float(row[key]) for row in rubric_rows for key in TREATMENT_ORDER[1:]]
    scores.extend(parse_float(row.get("Judge", "")) for row in judge_rows)
    start_tick = 0 if any(score < 0.45 for score in scores) else 5

    def score_x(value: float) -> float:
        lower = start_tick / 10 - 0.05
        return 240 + (value - lower) * 869 / (1 - lower)

    rows = sorted(rubric_rows, key=lambda row: (row["Dimension"] != "Overall", -delta(row)))
    elements = [
        text(240, 81, "Rubric profile: 0.4.0 advantages over 0.3.9", 19, anchor="start", bold=True)
    ]
    for x, treatment in [(465, "COMET_FULL_040_BETA"), (670, "COMET_FULL_039")]:
        elements.extend(
            [
                marker(x, 26, treatment),
                text(x + 15, 31, TREATMENT_LABELS[treatment] + " rubric", anchor="start"),
            ]
        )
    elements.extend(
        [marker(880, 26, "CONTROL", judge=True), text(895, 31, "LLM judge", anchor="start")]
    )
    for tick in range(start_tick, 11):
        x = score_x(tick / 10)
        elements.append(f'<path d="M{x} 102V691" stroke="#e5e7eb"/>')
        elements.append(text(x, 713, f"{tick / 10:.1f}"))
    elements.append('<path d="M240 102V691H1299" fill="none" stroke="#98a2b3"/>')
    step = 589 / max(1, len(rows))
    for index, row in enumerate(rows):
        dimension = row["Dimension"]
        y = 102 + (index + 0.5) * step
        elements.append(text(227, y + 5, DIMENSION_LABELS.get(dimension, dimension), anchor="end"))
        current, baseline = [score_x(parse_float(row[key])) for key in TREATMENT_ORDER[1:]]
        gain = delta(row)
        blue = COLORS["COMET_FULL_040_BETA"]
        if math.isfinite(current) and math.isfinite(baseline):
            color = "#98a2b3" if abs(gain) < 0.005 else blue
            elements.append(
                f'<path d="M{current} {y}H{baseline}" stroke="{color}" '
                'stroke-width="3" opacity="0.72"/>'
            )
        for x, treatment in zip((current, baseline), TREATMENT_ORDER[1:]):
            if math.isfinite(x):
                elements.append(marker(x, y, treatment))
        elements.append(
            text(
                1243,
                y + 5,
                f"{gain:+.2f}" if math.isfinite(gain) else "N/A",
                anchor="start",
                color=blue if gain > 0 else "#475467",
                bold=gain >= 0.07,
            )
        )
        if dimension in ("artifact_quality", "spec_drift", "main_flow"):
            for offset, treatment in enumerate(TREATMENT_ORDER, start=-1):
                value = judge_value(judge_rows, dimension, treatment)
                if math.isfinite(value):
                    x, cy = score_x(value), y + offset * step * 0.25
                    elements.extend(
                        [
                            marker(x, cy, treatment, judge=True),
                            text(
                                x + 14, cy + 4, f"{value:.2f}", 12, anchor="start", color="#475467"
                            ),
                        ]
                    )
    elements.append(text(770, 741, "Mean score", 16))
    elements.append(
        text(
            14,
            775,
            "Source: same k=5 LangSmith comparison report. "
            "Filled markers are deterministic rubric means; hollow diamonds are independent LLM-as-judge means.",
            13,
            anchor="start",
            color="#667085",
        )
    )
    save_figure(output, elements, 4069, 2368)


if __name__ == "__main__":
    main()
