---
name: scientific-writing
description: Write, revise and check papers, theses, reports, abstracts, posters, grant proposals and answers to reviewers, with formatted references, as Word, PDF, LaTeX or a web page. Use it for any text that rests on evidence, and to review a draft.
---

## Before you write

Put the whole paper in four sentences: what wasn't known, what was done, what was found, what follows. If that can't be done yet, the work isn't ready to be written up.

Then list the claims, and beside each its evidence: a figure, a number in `results/`, or a reference you have read. A claim with nothing beside it goes, or is marked as what you think. The figures in their order are the story; choose them before you write a word.

Write in Markdown with Pandoc's citations, unless the user has a LaTeX project or a template:

```markdown
---
title: Shade slows the growth of basil
author: A. Name
bibliography: refs.bib
abstract: |
  …
---

# Introduction

Basil grows best in the warm [@author2019word], though @other2005word found …

![**Figure 1. Shaded plants stay lighter.** Dry mass after 30 days. Points are plants, lines medians; n = 20 in each group.](figures/mass.png)
```

## Its parts

The order to write in is methods, results, introduction, discussion, abstract, title.

- **Title**: what was found, or what was asked. No "a study of".
- **Abstract**: a sentence or two each on why, what was done, what was found with the main number, and what it means. It has to stand alone.
- **Introduction**: what is known, what isn't, what this does about it. Three or four paragraphs, narrowing.
- **Methods**: enough that someone could do it again: who or what, how many and why so many, what was done, what was measured, how it was analysed, with which versions. In the past tense.
- **Results**: what was found, in the order of the figures, each paragraph beginning with its finding. Numbers with their intervals. No explaining yet.
- **Discussion**: the answer first, then how it fits with others' work, what else could explain it, what limits it, and what follows. Claim no more than the design allows.
- **At the end**: where the data and the code are, who did what, who paid, competing interests. Ask the user for these; don't make them up. Many journals want the use of AI tools stated: tell the user.

For other forms: a report for people who decide begins with the answer and what to do. A grant proposal says why it matters, why now, why them, and what happens if it fails. An answer to reviewers quotes each point, says what was changed and where, and gives reasons where nothing was.

## How it reads

- One idea in a paragraph, said in its first sentence. The known comes before the new.
- Short sentences, with verbs that do something: "we measured", not "measurement was performed". Cut "it is important to note that", "interestingly", "novel", "very", "delve".
- One word for one thing, all the way through. Write an abbreviation out the first time, and only have it if it comes back often.
- Say it as surely as the evidence is: "shows", "suggests", "is consistent with". Once is enough hedging.
- Keep the user's own voice when you revise. Say what you changed in what it means, not only in how it reads.

Reporting guides say what a kind of study must state: CONSORT for trials, STROBE for observational studies, PRISMA for reviews, ARRIVE for animals. Follow the one that fits, and the journal's own instructions before anything else.

## Check it

```sh
node ${CLAUDE_SKILL_DIR}/check-paper.mjs paper.md          # or paper.tex
node ${KIT_ROOT}/skills/literature/papers.mjs check refs.bib
```

The first finds citations with no entry, missing pictures, figures the text never mentions, what is still to be done, p-values that can't be, abbreviations never written out, and missing parts, and counts the words in each. The second finds references that don't exist. Then do what neither can: compare every number in the text with `results/`, and every cited claim with the paper it cites.

## Make the file

```sh
pandoc paper.md --citeproc -o paper.docx                                       # Word
pandoc paper.md --citeproc -s --embed-resources --mathml --css ${CLAUDE_SKILL_DIR}/paper.css -o paper.html
pandoc paper.md --citeproc -o paper.pdf --pdf-engine=xelatex                    # with LaTeX installed; or tectonic, typst
```

- Without LaTeX, print the web page to PDF with a Chrome there is: `chrome --headless --no-pdf-header-footer --print-to-pdf=paper.pdf paper.html`.
- A journal's citation style: get its .csl from `https://www.zotero.org/styles/<name>` (`nature`, `apa`, `vancouver`, `ieee`) and add `--csl nature.csl`. A Word template: `--reference-doc template.docx`.
- For LaTeX, `pandoc -s paper.md --biblatex -o paper.tex`, or write into the journal's class.
- Without Pandoc, hand over the Markdown and the .bib, and say what is missing.

Look at the result, page by page, before you hand it over: `pdftoppm -r 70 -png paper.pdf page`, then view_image.
