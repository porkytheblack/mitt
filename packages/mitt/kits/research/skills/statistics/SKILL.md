---
name: statistics
description: Choose, run, check and report statistical tests, models and intervals. Use it before testing a difference or a relation, fitting a regression, giving a p-value or a confidence interval, or judging the statistics in someone else's paper.
---

Start from the question and from how the data came about, not from the test. Ask: what is one independent observation? Ten cells from one mouse are one mouse. Repeated measures, pupils in a class and days in a row aren't independent, and treating them so is the commonest way to find what isn't there.

## Which method

| You want to know | Outcome | Use | Its size |
| --- | --- | --- | --- |
| Do two groups differ? | a number | Welch's t-test (not Student's); with few and skewed values a permutation test | difference in means with 95% CI |
| Before and after in the same ones? | a number | paired t-test on the differences | mean difference with CI |
| Do several groups differ? | a number | one model with the group in it, then the comparisons you planned, corrected | each difference with CI |
| Do shares differ? | yes or no | two proportions; Fisher's exact test for small counts; logistic regression with other variables | risk difference and ratio with CI |
| Do two things go together? | two numbers | look at the plot; Pearson if straight, Spearman if only rising or falling | r with CI |
| What goes with the outcome, others held equal? | a number / yes or no / a count | linear / logistic / negative binomial regression | coefficient or ratio with CI |
| Grouped or repeated? | any | a mixed model, or standard errors clustered by the unit | as above |
| How long until? | a time, some not yet over | Kaplan–Meier, Cox regression | hazard ratio with CI |
| How well does it predict? | any | cross-validation, split by the unit and by time | error on data it hasn't seen, beside a simple rule |

Most of these are one linear model. When in doubt, write the model down, and simulate data from it with a known effect: a method that can't get back what you put in isn't the right one.

```python
import numpy as np, scipy.stats as st, statsmodels.formula.api as smf

test = st.ttest_ind(a, b, equal_var=False)                       # Welch
low, high = test.confidence_interval()                           # of the difference in means
fit = smf.ols("mass ~ treatment + site", data).fit(cov_type="HC3")
fit = smf.mixedlm("mass ~ treatment * day", data, groups="plant").fit()

rng = np.random.default_rng(1)                                   # an interval for anything else
boot = st.bootstrap((x,), np.median, rng=rng).confidence_interval   # random_state= before SciPy 1.15
```

## Check it

- Plot the residuals against what was fitted, and in the order of time or place. A pattern is something the model doesn't know. Don't test for normality to choose a test: with many values it always fails, with few it never does.
- With several comparisons, correct for them (`statsmodels.stats.multitest.multipletests`, `holm` for a few that all matter, `fdr_bh` for screening many) and say how many there were.
- Logistic regression needs about ten or more of the rarer outcome for each thing you put in. Variables that say the same thing make each other's coefficients meaningless.
- Put in what comes before both the cause and the outcome. Leave out what lies between them, or what both lead to: holding that equal makes relations that aren't there. Draw the arrows first.
- Without random assignment, "goes with" is as far as it goes. Say what else could explain it.
- Run it again without the most influential points, and with the other defensible choice for each decision you made. If the answer changes, that is the result.

## Report it

- Estimate, interval, test, in the units of the question: "Treated plants were 1.4 g heavier (95% CI 0.6 to 2.2; Welch's t(37.2) = 3.5, p = 0.001; n = 21 and 20)".
- Give p to two or three digits, `p < 0.001` below that, never `p = 0.000`, and never only "significant" or "n.s.".
- Not significant doesn't mean no effect. Look at the interval: if it holds effects that would matter, the data can't tell. If it doesn't, say that anything larger is unlikely.
- Say which it is: standard deviation (how spread out the values are), standard error or interval (how sure the mean is). Always give n, and what n counts.
- Round to what the data can carry: two or three digits for most things.

## Someone else's statistics

Check: is n the number of independent units? Do the degrees of freedom fit n? Do test, degrees of freedom and p agree (recompute p)? Can the mean come from whole numbers with that n? How many outcomes were measured, and how many reported? Was the analysis planned? Is "A was significant, B was not" used to say that A and B differ, without testing it?
