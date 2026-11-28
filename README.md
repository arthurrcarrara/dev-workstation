# dev-workstation

A stack-agnostic harness for AI-assisted development with Claude Code. It installs inside a project but stays invisible to it: write boundaries, git scope (local commits only, on the feature branch you hand over), a loop guard, a card pipeline with ready/done checks, behavior recipes for any interface (UI, API, CLI, jobs, libraries), and a local knowledge repo that learns the project's business rules as you work. Works with any stack and any kind of work: new features, fixes, modernization, discovery. A generated console page is your UI for all of it: board, documents, decisions and what to do next.

```bash
node install.mjs ../your-project
```

See **[WORKSTATION.md](WORKSTATION.md)**. Tests: `node tests/test-workstation.mjs`.
