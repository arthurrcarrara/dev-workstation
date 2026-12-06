# Business rules: <domain>

> The project's business rules, whatever their origin: read from code, stated in a spec, or
> told by a stakeholder. Every rule cites its source and its status. A rule is a contract only
> once it is **confirmed** AND proven by a test (usually a recipe that cites it in `rules:`).

| ID | Rule (in business language) | Source | Status | Proven by |
|---|---|---|---|---|
| R-<domain>-001 | Orders over X need manager approval | code: src/orders/submit.js:142 @a1b2c3d | draft | — |
| R-<domain>-002 | A refund can't exceed the amount paid | spec: CARD-12 | confirmed | — |
| R-<domain>-003 | Invoices are numbered per year | stakeholder: finance, 2026-11-20 | confirmed | billing/02-number |

Source:  `code: <file>:<line> @<commit>` · `spec: <card or doc>` · `stakeholder: <who>, <date>`
Status:  `draft` (written down, unverified) → `confirmed` (a human agreed) → `locked` (every recipe citing it is proven;
         prove.mjs and lock-rules.mjs set it, never by hand)
         `superseded` (replaced by another rule: say which) · `constraint` (scope or architecture: nothing to prove)

## Open questions
Anything ambiguous goes to .workstation/knowledge/decisions/open/DEC-xxx.md, linked here.
