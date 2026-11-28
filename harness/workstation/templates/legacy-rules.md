# Legacy rules: <domain>

> Written by the legacy-inspector role only. Every rule cites its source and its status.
> A rule is a contract only once it is **confirmed** AND has a characterization test.

| ID | Rule (business language) | Source (file:line) | Status | Test |
|---|---|---|---|---|
| R-<domain>-001 | Orders over X need manager approval | legacy/src/orders/submit.js:142 | inferred | — |

Status values: `inferred` (read from code, unverified) → `confirmed` (a human agreed) → `locked` (characterization test exists).

## Open questions
Anything ambiguous goes to knowledge/decisions/open/DEC-xxx.md, linked here.
