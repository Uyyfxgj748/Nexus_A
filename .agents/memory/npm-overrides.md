---
name: NPM overrides in imported projects
description: Dependency-install behavior to watch for when an imported Node project uses npm overrides.
---

When an imported Node project uses an `overrides` entry for a direct dependency, installing an unpinned package can rewrite the direct dependency to a newer version and leave npm reporting `EOVERRIDE`. Keep the direct dependency and override compatible with the project’s original declarations, then validate with `npm ls`.

**Why:** Replit’s package installation can choose the latest available package even when the repository pins a compatible range, so the package manifest and lockfile can drift during setup.

**How to apply:** Inspect `package.json` overrides before installing. After installation, check the diff and run `npm ls --depth=0`; restore unintended manifest or lockfile changes before restarting the workflow.