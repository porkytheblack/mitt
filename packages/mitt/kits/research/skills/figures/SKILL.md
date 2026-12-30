---
name: figures
description: Make charts, graphs, plots, maps and diagrams of data, for a paper, a report, slides or a reply, that can be read at the size they are shown and by people who don't see all colours. Use it before drawing any data.
---

## In a reply, or for a file

A quick look at a few numbers in your reply is a ```` ```chart ```` block, which the web page draws:

```chart
type: line
title: Mean temperature
unit: °C
source: Station 4, daily means
Month, 2023, 2024
2024-01, 4.1, 5.0
2024-02, 5.2, 6.8
2024-03, 7.9, 8.4
```

`type` is line, area, bar or scatter (`Name, x, y` names each point). At most eight lines and forty bars. Anything to keep, print or publish is a file, with matplotlib:

Copy `${CLAUDE_SKILL_DIR}/figure.py` beside the script that draws. It sets type, sizes and colours for print, and has:

```python
import figure                                             # before pyplot

fig, ax = figure.new(width="single")                      # 89 mm; "wide" 120, "double" 183, or millimetres
fig, axes = figure.new(1, 2, width="double", height=70)   # panels
figure.points(ax, {"Control": a, "Treated": b})           # every value and the median, for groups up to a few hundred
figure.name_lines(ax)                                     # names at the lines' ends, in place of a legend
figure.letters(axes)                                      # a, b, c
figure.save(fig, "figures/growth")                        # .png, .svg and .pdf; says which axis has no name
```

`figure.COLOURS` come in a fixed order: the same thing has the same colour in every figure. `figure.MARKS` go with them. `cmap=figure.AMOUNT` for little to much, `figure.EITHER_WAY` with `vmin=-m, vmax=m` for below and above. Run it with `uv run --with matplotlib`, or name matplotlib in the script's dependencies.

For something to explore, make one HTML file with Plotly (`fig.write_html(path, include_plotlyjs=True)`). For a diagram of steps or parts, write SVG or Mermaid.

## Which figure

First say in a sentence what it is to show. That sentence is the start of the caption, and decides the form:

- Groups compared: every value (`points`), or boxes from about fifty values each. A bar with an error bar hides both the spread and the number.
- Counts and totals: bars, lying down when the names are long, sorted, and always from nought.
- Over time: a line. Gaps in the data are gaps in the line.
- Two numbers: a scatter. Thousands of points: `hexbin`, or more transparent ones.
- Estimates from a model or from several studies: a point and its interval for each, with a line at no effect.
- One spread: a histogram, and try two widths of bin.
- Parts of a whole: one stacked bar, or just the numbers. Not a pie of more than three.
- More than about four lines: small panels with the same axes, or all grey but the one that matters.

## What makes it right

- One y axis. Two scales in one plot can be made to show anything: use two panels.
- Every axis says what it is and in which unit. A log scale says so.
- Say in the caption what the bars or bands are (SD, SE, 95% CI) and what n is.
- Never a rainbow. Never red and green alone. If colour tells things apart, let shape or a name do so as well.
- Leave out what says nothing: 3D, shadows, frames, heavy grids, a title that repeats the axes.
- Don't cut an axis to make a difference look large, and don't smooth without saying so.

Look at the .png with view_image before you hand it over: does anything overlap, is anything cut off, can the smallest text be read? Then ask what someone would conclude from it in five seconds, and whether that is true. Hand over the .png to look at, and the .pdf or .svg when it goes into a paper.
