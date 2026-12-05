---
name: console
description: Regenerate the workstation console (one page with every card, recipe, business rule, decision, debt item and metric, plus what to do next with ready-to-paste messages) and give the human its location. Use when the user types /console or asks for the console, the board, or "where are we".
disable-model-invocation: true
---

# /console

1. Run `node .workstation/bin/gen-console.mjs`. It writes `.workstation/state/console.html`, a self-contained page that is never committed anywhere.
2. Tell the human, in one or two lines:
   - the path to open in their browser: `<project root>/.workstation/state/console.html`
   - the first item of its "Now" tab, in your own words (what they need to do now)
3. If this session can publish artifacts or pages, offer to publish the console as a private page and keep updating the same one. Don't publish without asking: it contains the project's knowledge (specs, rules, decisions).

The page is static (tabs: Now, Board, Card, Docs, Rules & recipes, Decisions, Changes, Debt, Metrics, Settings; links like `console.html#card/CARD-3` open a tab directly): its buttons copy messages for the human to paste back into this session. When they paste one ("Decision DEC-002: ...", "Plan for CARD-3 approved...", "Change the plan for ..."), act on it like any other instruction.

For a live console without copy and paste, the human runs `node .workstation/bin/serve.mjs --open` in their own terminal (you can't start it: it's theirs, and bash-guard blocks it). Mention it once if they keep pasting messages.
