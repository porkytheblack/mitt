---
name: literature
description: Find papers, read them, follow their citations, collect references in a .bib and check that every reference exists and is given correctly. Use it for a literature review, for "what does the research say", for finding a source for a claim, and before handing over anything with references.
---

`papers.mjs` asks OpenAlex, Crossref, arXiv and PubMed. It needs Node alone, and no key.

```sh
node ${CLAUDE_SKILL_DIR}/papers.mjs search "sleep memory consolidation" --from 2015 --sort cited --limit 15
node ${CLAUDE_SKILL_DIR}/papers.mjs search "statins dementia" --in pubmed --reviews --abstracts
node ${CLAUDE_SKILL_DIR}/papers.mjs get 10.1038/nature12373 arXiv:1706.03762     # with the abstract
node ${CLAUDE_SKILL_DIR}/papers.mjs refs 10.1038/nature12373                     # what it cites
node ${CLAUDE_SKILL_DIR}/papers.mjs cited-by 10.1038/nature12373                 # what cites it
node ${CLAUDE_SKILL_DIR}/papers.mjs bib 10.1038/nature12373 --to refs.bib        # adds it, says its key
node ${CLAUDE_SKILL_DIR}/papers.mjs check refs.bib                               # are they all real?
```

- `--in openalex` (the default) looks in titles and abstracts of nearly everything. `pubmed` is best for medicine and biology and knows its subject headings; `arxiv` for physics, mathematics and computing, with its own `ti:` and `au:`; `crossref` for finding one paper by a title you half know.
- `--json` gives all there is of each, for a script. `--abstracts` shows them in the list.
- OpenAlex takes `"exact words"`, `OR` and `NOT`. Few words find more than many.

## Finding what matters

1. Write the question's parts down (who or what, what is done to it, compared with what, measured how) and the other names each goes by. Search for each combination, in at least two places.
2. Begin with recent reviews and meta-analyses (`--reviews`): they tell you the vocabulary, the main papers and the quarrels.
3. From two or three central papers go both ways, `refs` and `cited-by`, until the same ones keep coming back.
4. Look for the other side on purpose: "no effect of …", "failure to replicate …", "critique of …".
5. Choose by title and abstract, then by reading. Write down why you left something out that a reader would expect.

For a systematic review, fix the questions, databases, search terms, dates and grounds for leaving out before you search, keep every search with its date and number of hits, and count what was dropped at each step (that is the PRISMA flow diagram).

## Reading

- `get` gives the abstract and, after `read it:`, where the whole text is free. Fetch that page. For arXiv, `https://arxiv.org/html/<number>` reads better than the PDF. PubMed Central has whole papers as pages.
- For a PDF: download it to the scratch folder, `pdftotext -layout paper.pdf -`, or without poppler `uv run --no-project --with pypdf python -c "…"`. To see a figure, `pdftoppm -r 110 -f 3 -l 3 -png paper.pdf page` and view_image.
- When there is no free text, work from the abstract, and say that you did. Don't get round a paywall.
- Take the numbers from methods and results, not from the abstract or the discussion. Note for each: the question, the design, who or what and how many, what was measured, the effect with its interval, who paid, what weakens it.
- Weigh rather than count. A large randomised trial or a good meta-analysis outweighs many small studies. Preprints haven't been reviewed: say so. How often a paper is cited says that it is known, not that it is right.

## References

- Add each paper with `bib`, never from memory. It tells you the key to cite it by (`[@kucsko2013nanometre]`).
- Before you hand over anything with references, run `check`. WRONG: the DOI leads to another paper, or to none. UNKNOWN: it wasn't found; find it yourself or take it out. RETRACTED: don't rest anything on it.
- `check` shows that a paper exists. That it says what you cite it for, only reading shows: open it again for every claim that matters.
- For something you can't search for this way (a book, a standard, a web page), write the entry by hand from the thing itself, with its address and the date you saw it.
