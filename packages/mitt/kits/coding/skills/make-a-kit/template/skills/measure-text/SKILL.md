---
name: measure-text
description: Count a text's words and sentences and find the longest ones. Use it on every draft before handing it over.
---

`node ${CLAUDE_SKILL_DIR}/measure.mjs draft.md` prints the length, the reading time, and the five longest sentences with the line each starts on. It leaves out code blocks and Markdown's signs. A sentence of more than 30 words usually reads better as two.
