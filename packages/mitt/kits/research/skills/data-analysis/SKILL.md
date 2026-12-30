---
name: data-analysis
description: Look through, clean, analyse and summarise data in CSV, TSV, JSON, Excel, Parquet or a database, with a script that can be run again. Use it whenever the user gives you data or asks what is in it, what stands out, or how things compare or change.
---

## See what there is

```sh
node ${CLAUDE_SKILL_DIR}/profile.mjs data.csv [--by group] [--json]
```

It reads .csv, .tsv, .json and .jsonl (also .gz) of any size and changes nothing. For each column you get its kind, what is missing and how that is written, its spread, its commonest values, and what to look at: stand-ins like -999, one thing written two ways, days and months that could be either, rows that are there twice. `--by` gives the numbers for each group.

Then find out what no program can tell: what one row is, what the units are, how it was collected, who or what isn't in it. Read a codebook or README if there is one, and ask the user what only they know.

## A script that runs from start to end

Python with uv needs no setting up. The script says what it needs, and runs the same next year:

```python
# /// script
# requires-python = ">=3.10"
# dependencies = ["pandas>=2", "matplotlib>=3.8", "scipy", "statsmodels"]
# ///
import pandas as pd

raw = pd.read_csv("data/raw/survey.csv", na_values=["-999"], dtype={"postcode": str})
print(f"{len(raw)} rows came")
data = raw.drop_duplicates()
print(f"{len(data)} without those that are there twice")
data = data[data.age.between(18, 110)]
print(f"{len(data)} with an age that can be")
assert data.id.is_unique
data.to_csv("data/clean/survey.csv", index=False)
```

`uv run analysis/01_clean.py`. Without uv: `python3 -m venv .venv && .venv/bin/pip install pandas matplotlib scipy statsmodels`. Excel needs `openpyxl`, Parquet `pyarrow`; for files too large for memory use `duckdb`, which queries CSV and Parquet where they lie. Use R when the user or the project does.

- Keep apart `data/raw` (never written to), `data/clean`, `analysis/` with numbered scripts, `figures/` and `results/`. In a project that has its own order, follow it.
- Print how many rows there are after each step that can lose some. A merge can lose or multiply them: `merge(..., validate="one_to_one", indicator=True)`.
- Set codes and dates down as what they are when you read them: `dtype=str` for postcodes and IDs, `format=` for dates. Check a unit against a value you know.
- Decide what to do about missing values on purpose, and say it. First see whether what is missing goes with something: that is a finding, and dropping those rows changes the answer.
- Don't drop a value for being far from the rest. Find out what it is. If it stays in doubt, give the result with and without it.
- Write the numbers that go into the text to a file (`results/numbers.json`) and copy them from there.

## Look, then compute

1. Plot each variable that matters by itself, then against the outcome, then over time or by group. The figures skill has what you need.
2. Compare like with like: rates rather than counts when groups differ in size, one time of year with the same, prices with inflation taken out.
3. Split by the obvious third thing (age, site, year) before you believe a difference: it can vanish or turn round.
4. For a test, a model or an interval, read the statistics skill first.
5. Check the main number another way: by hand for a few rows, with a second method, or against a published total.

Say what you found in the user's words: "sales fell by 12% (from 4,100 to 3,600 a month), nearly all of it in the north". Then what the data can't say.
