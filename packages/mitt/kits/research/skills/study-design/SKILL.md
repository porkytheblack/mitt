---
name: study-design
description: Plan an experiment, a survey, an A/B test or an observational study before anything is measured, with the hypothesis, the design, how many observations are needed and the analysis plan. Use it when the user wants to find something out by measuring, or asks how large a sample they need.
---

Settle these in order, and write them down as the plan. What was decided before the data came is worth more than anything decided after.

1. **The question**, in one sentence: in whom, what is compared with what, what is measured, when. Then the hypothesis, and what result would count against it.
2. **One main outcome.** Others are secondary, and named now. How is it measured, in which unit, how well does it repeat?
3. **The design.** The strongest that can be done:
   - Assign at random if you can, with a script and a seed, and within blocks (site, batch, sex) that matter. Balanced by convenience isn't random.
   - Have a control that differs only in the thing under test. Hide who has what from those who take part, measure or analyse, as far as it goes.
   - Compare each with itself (a crossover, or before and after with a control) when what is done wears off: it needs far fewer.
   - If you can't assign: write down what else could explain the result, and measure that too.
4. **The unit.** What is assigned is what is counted: if classes are assigned, n is the number of classes. Spread the treatments over days, plates and machines, or their differences become the treatment's.
5. **How many.** From the smallest effect that would matter to someone, not from the one you hope for, nor from the one a small pilot showed:

```python
# uv run --no-project --with statsmodels python size.py
from statsmodels.stats.power import TTestIndPower, NormalIndPower
from statsmodels.stats.proportion import proportion_effectsize

print(TTestIndPower().solve_power(effect_size=5 / 12, power=0.9, alpha=0.05))                              # a difference of 5 where the SD is 12: 122 in each group
print(NormalIndPower().solve_power(effect_size=proportion_effectsize(0.12, 0.10), power=0.8, alpha=0.05))  # 10% to 12%: 3,835 in each group
```

   - Take the spread from earlier studies (the literature skill) or a pilot, and show how the number changes if it is a fifth larger.
   - For clusters, multiply by 1 + (m − 1) × ICC, with m in each cluster. Add what you expect to lose.
   - For anything else, simulate: make data with the effect in it, analyse it as planned, a thousand times over, and count how often you find it. The code is then your analysis, and tested.
   - For a survey or an estimate, choose n for the width of the interval: for a share, about ±1/√n at worst.
   - If the number can't be had, say so now. A study too small to answer its question costs the same people's time.
6. **The analysis plan.** The model, written out; what is left out and when; what happens to missing values; how many comparisons, and how they are corrected; when you stop. Looking early and stopping when it looks good makes false findings: fix n, or plan the looks and correct for them.
7. **What could go wrong**, and what you would do. Ethics approval, consent and personal data, where there are people or animals: tell the user what they have to have before they start. You can't judge that for them.

Then try the plan on simulated data from start to end, labelled as simulated, with the figure you mean to show. What is missing from the plan shows there.

Hand over the plan as a document (scientific-writing has how), with the script for the number and the one for the assignment. For research that will be published, suggest registering it first (osf.io, or a trials registry for anything clinical).
