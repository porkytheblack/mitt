"""Figures that look the same throughout a paper, can be told apart by everyone, and are saved in the form journals take.

Copy it beside the script that makes the figures, so that the two go together:

    import figure

    fig, ax = figure.new(width="single")           # single (89 mm), wide (120 mm) or double (183 mm)
    for name, group in data.groupby("treatment"):
        ax.plot(group.day, group.mass, label=name)
    ax.set(xlabel="Time (days)", ylabel="Dry mass (g)")
    figure.name_lines(ax)                          # names at the ends of the lines, in place of a legend
    figure.save(fig, "figures/growth")             # growth.png, growth.svg and growth.pdf

Needs matplotlib.
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap

#: One for each thing that is told apart, always in this order. Next to each other they stay apart for people who don't see all colours.
COLOURS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"]
INK, QUIET, LINES = "#1f1f1e", "#5f5e5b", "#e4e3df"
#: The marks that go with them, for where a colour alone would have to do.
MARKS = ["o", "s", "^", "D", "v", "P", "X", "*"]
WIDTHS = {"single": 89, "wide": 120, "double": 183}

#: Little to much, and less than to more than a middle that means something.
AMOUNT = LinearSegmentedColormap.from_list("amount", ["#eaf2fc", "#9cc5f3", "#4a94e6", "#1a62b5", "#0b2f5c"])
EITHER_WAY = LinearSegmentedColormap.from_list("either_way", ["#8c2f0b", "#f47230", "#f3f2ef", "#257de0", "#0b3a75"])

STYLE = {
    "figure.dpi": 150,
    "figure.constrained_layout.use": True,
    "savefig.dpi": 300,
    "savefig.facecolor": "white",
    "font.family": "sans-serif",
    "font.sans-serif": ["Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"],
    "font.size": 8,
    "axes.titlesize": 9,
    "axes.titlelocation": "left",
    "axes.labelsize": 8,
    "xtick.labelsize": 7,
    "ytick.labelsize": 7,
    "legend.fontsize": 7,
    "legend.frameon": False,
    "text.color": INK,
    "axes.labelcolor": INK,
    "axes.edgecolor": QUIET,
    "xtick.color": QUIET,
    "ytick.color": QUIET,
    "axes.linewidth": 0.6,
    "xtick.major.width": 0.6,
    "ytick.major.width": 0.6,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "axes.axisbelow": True,
    "axes.grid": True,
    "axes.grid.axis": "y",
    "grid.color": LINES,
    "grid.linewidth": 0.6,
    "lines.linewidth": 1.5,
    "lines.markersize": 4,
    "patch.linewidth": 0,
    "errorbar.capsize": 0,
    "axes.prop_cycle": plt.cycler(color=COLOURS),
    "image.cmap": "viridis",
    # Text stays text: it can be searched, and the journal can set it in its own type.
    "pdf.fonttype": 42,
    "svg.fonttype": "none",
    # The same data gives the same file.
    "svg.hashsalt": "figure",
}
plt.rcParams.update(STYLE)


def new(rows: int = 1, columns: int = 1, *, width: str | float = "single", height: float | None = None, **more):
    """A figure and its axes, as wide as it will be printed, so that its text comes out at the size it says."""
    across = WIDTHS.get(width, width) if isinstance(width, str) else width
    if isinstance(across, str):
        raise ValueError(f'There is no width "{width}": {", ".join(WIDTHS)}, or a number of millimetres')
    down = height or across / columns * 0.72 * rows
    return plt.subplots(rows, columns, figsize=(across / 25.4, down / 25.4), **more)


def letters(axes, start: str = "a") -> None:
    """Names the panels a, b, c …, above their upper left corners."""
    flat = axes.flat if hasattr(axes, "flat") else axes
    for index, ax in enumerate(flat):
        ax.set_title(chr(ord(start) + index), loc="left", fontweight="bold", fontsize=9)


def name_lines(ax) -> None:
    """Writes each line's name at its end, moved apart where they would touch. Call it last, when the axes are as they will be."""
    lines = [line for line in ax.get_lines() if not line.get_label().startswith("_") and len(line.get_xdata())]
    if not lines:
        return
    figure_, room = ax.figure, plt.rcParams["legend.fontsize"] * 1.25 * ax.figure.dpi / 72
    figure_.canvas.draw()
    ends = []
    for line in lines:
        x, y = line.get_xdata()[-1], line.get_ydata()[-1]
        ends.append([ax.transData.transform((ax.convert_xunits(x), ax.convert_yunits(y)))[1], line, x, y])
    ends.sort(key=lambda end: end[0])
    wanted = [end[0] for end in ends]
    placed = list(wanted)
    for _ in range(200):
        moved = False
        for i in range(1, len(placed)):
            short = room - (placed[i] - placed[i - 1])
            if short > 0.01:
                placed[i - 1] -= short / 2
                placed[i] += short / 2
                moved = True
        if not moved:
            break
    for want, at, (_, line, x, y) in zip(wanted, placed, ends):
        ax.annotate(line.get_label(), (x, y), xytext=(5, (at - want) * 72 / figure_.dpi), textcoords="offset points", va="center", color=INK, fontsize=plt.rcParams["legend.fontsize"], annotation_clip=False)
        ax.plot([x], [y], marker="o", markersize=3.5, color=line.get_color(), label="_end", clip_on=False)
    legend = ax.get_legend()
    if legend:
        legend.remove()


def points(ax, groups: dict, *, colours: list[str] | None = None, spread: float = 0.28, seed: int = 0) -> None:
    """Every value of each group as a point, with its median: shows what a bar with an error bar hides."""
    import random

    chance = random.Random(seed)
    for index, (name, values) in enumerate(groups.items()):
        values = [value for value in values if value == value]
        ordered = sorted(values)
        middle = (ordered[(len(ordered) - 1) // 2] + ordered[len(ordered) // 2]) / 2
        colour = (colours or COLOURS)[index % len(colours or COLOURS)]
        ax.plot([index + chance.uniform(-spread, spread) / 1.4 for _ in values], values, linestyle="none", marker="o", markersize=3, markeredgewidth=0, alpha=0.55, color=colour)
        ax.plot([index - spread, index + spread], [middle, middle], color=INK, linewidth=1.5, solid_capstyle="round")
    ax.set_xticks(range(len(groups)), [f"{name}\n(n = {sum(value == value for value in values)})" for name, values in groups.items()])
    ax.set_xlim(-0.6, len(groups) - 0.4)


def save(fig, path: str | Path, kinds: tuple[str, ...] = ("png", "svg", "pdf")) -> list[Path]:
    """Saves it once for each kind, and says what is wrong with it: axes without a name or a unit, more colours than there are."""
    base = Path(path)
    base = base.with_suffix("") if base.suffix.lstrip(".") in kinds else base
    base.parent.mkdir(parents=True, exist_ok=True)
    made = []
    for kind in kinds:
        made.append(base.with_name(f"{base.name}.{kind}"))
        fig.savefig(made[-1], metadata={"Date": None} if kind == "svg" else {"CreationDate": None} if kind == "pdf" else None)
    for number, ax in enumerate(fig.axes, 1):
        if not ax.axison or not ax.has_data() or hasattr(ax, "_colorbar"):
            continue
        named = [name for name, label in (("x", ax.get_xlabel() or fig.get_supxlabel()), ("y", ax.get_ylabel() or fig.get_supylabel())) if not label]
        # A category's names say what they are; so does an axis that another panel shares.
        named = [name for name in named if not (name == "x" and any(text.get_text() and not _number(text.get_text()) for text in ax.get_xticklabels())) and not (name == "y" and any(text.get_text() and not _number(text.get_text()) for text in ax.get_yticklabels()))]
        named = [name for name in named if len(getattr(ax, f"get_shared_{name}_axes")().get_siblings(ax)) < 2]
        if named:
            print(f"Panel {number}: its {' and '.join(named)} axis has no name. Say what it is, with its unit.")
        lines = [line for line in ax.get_lines() if not line.get_label().startswith("_")]
        if len(lines) > len(COLOURS):
            print(f"Panel {number}: {len(lines)} lines share {len(COLOURS)} colours. Show fewer, or a panel for each.")
    print("Saved " + ", ".join(str(one) for one in made))
    return made


def _number(text: str) -> bool:
    try:
        float(text.replace("\N{MINUS SIGN}", "-").replace(",", "").rstrip("%"))
        return True
    except ValueError:
        return not text.strip() or "mathdefault" in text
