# dev-workstation

A stack-agnostic harness for AI-assisted development with Claude Code. It installs inside a project but stays invisible to it: write boundaries, git scope (local commits only, on the feature branch you hand over), a loop guard, a card pipeline with ready/done checks, UX recipes, and a local knowledge repo that learns the project's business rules as you work.

```bash
node install.mjs ../your-project
```

See **[WORKSTATION.md](WORKSTATION.md)**. Tests: `node tests/test-workstation.mjs`.
