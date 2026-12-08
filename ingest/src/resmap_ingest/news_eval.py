"""The C6 extraction eval (SPEC C6, ADR 0024 decision 5): scores extractions against the
hand-labelled items in eval/news/items.json. The same scoring runs on a live run and, per
PR, on a recorded one; the checks in news.py run on both, so the score is of what would be
stored, not of what the model said."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .news import Extraction, NewsItem, accept, item_from_json

EVAL_DIR = Path(__file__).resolve().parents[2] / "eval" / "news"

# Pass marks (SPEC C6 acceptance)
MIN_RELEVANT = 19  # of 20
MIN_F1 = 0.9

# USD per million tokens, Claude API pricing (input, output)
PRICES = {"claude-sonnet-5-5": (2.0, 10.0), "claude-opus-5-5": (4.0, 20.0)}


def load_items() -> list[tuple[NewsItem, dict[str, Any]]]:
    data = json.loads((EVAL_DIR / "items.json").read_text())
    return [(item_from_json(d), d["label"]) for d in data["items"]]


def key(e: dict[str, Any]) -> tuple[str, str, str]:
    return (e["type"], e["country"], e["product"])


@dataclass
class Report:
    relevant_right: int = 0
    items: int = 0
    tp: int = 0
    fp: int = 0
    fn: int = 0
    figures_wrong: list[str] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)
    misses: list[str] = field(default_factory=list)

    @property
    def f1(self) -> float:
        if self.tp == 0:
            return 0.0 if (self.fp or self.fn) else 1.0
        p, r = self.tp / (self.tp + self.fp), self.tp / (self.tp + self.fn)
        return 2 * p * r / (p + r)

    @property
    def passed(self) -> bool:
        return self.relevant_right >= MIN_RELEVANT and self.f1 >= MIN_F1 and not self.figures_wrong

    def summary(self) -> str:
        return (
            f"relevance {self.relevant_right}/{self.items} (mark {MIN_RELEVANT}), "
            f"events F1 {self.f1:.2f} (tp {self.tp}, fp {self.fp}, fn {self.fn}; mark {MIN_F1}), "
            f"figures and dates wrong: {len(self.figures_wrong)}, "
            f"dropped by the checks: {len(self.dropped)}"
        )


def score(results: dict[str, Extraction | None]) -> Report:
    rep = Report()
    for item, label in load_items():
        rep.items += 1
        x = results.get(item.id)
        if x is None:
            rep.misses.append(f"{item.id}: no extraction")
            rep.fn += len(label["events"])
            continue
        if x.relevant == label["relevant"]:
            rep.relevant_right += 1
        else:
            rep.misses.append(f"{item.id}: relevant={x.relevant}, labelled {label['relevant']}")
        kept, dropped = accept(item, x)
        rep.dropped += [
            f"{item.id}: {e.type} {e.country} {e.product}: {'; '.join(p)}" for e, p in dropped
        ]
        want = {key(e): e for e in label["events"]}
        got = {key(e.model_dump()): e for e in kept}
        for k, e in got.items():
            if k not in want:
                rep.fp += 1
                rep.misses.append(f"{item.id}: extra event {k}")
                continue
            rep.tp += 1
            w = want[k]
            for f in ("effective_from", "stated_share", "stated_capacity_t"):
                have = getattr(e, f)
                have = have.isoformat() if hasattr(have, "isoformat") else have
                if have != w[f]:
                    rep.figures_wrong.append(f"{item.id}: {k} {f} = {have}, labelled {w[f]}")
        for k in want.keys() - got.keys():
            rep.fn += 1
            rep.misses.append(f"{item.id}: missed event {k}")
    return rep


def cost(model: str, usage: list[Any]) -> float:
    i, o = PRICES[model]
    return sum(u["input_tokens"] * i + u["output_tokens"] * o for u in usage) / 1e6


def save_recording(model: str, results: dict[str, Any], usage: list[Any]) -> Path:
    path = EVAL_DIR / f"recorded-{model}.json"
    path.write_text(
        json.dumps(
            {"model": model, "usage": usage, "extractions": results},
            indent=2,
            ensure_ascii=False,
            default=str,
        )
        + "\n"
    )
    return path


def load_recording(model: str) -> dict[str, Extraction | None]:
    data = json.loads((EVAL_DIR / f"recorded-{model}.json").read_text())
    return {
        k: (Extraction.model_validate(v) if v is not None else None)
        for k, v in data["extractions"].items()
    }
