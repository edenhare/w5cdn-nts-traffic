# Contributing to W5CDN NTS Traffic Manager

Thank you for your interest in improving **W5CDN NTS Traffic Manager**!

---

## 1. Licensing, Ownership & Contributor License Agreement (CLA)

- **Project License**: W5CDN NTS Traffic Manager is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE).
- **Project Ownership**: Copyright © 2026 **Eden Hare (W5CDN)**.
- **CLA Required for External PRs**: Before any external Pull Request can be merged, contributors must sign our lightweight [Contributor License Agreement (CLA.md)](CLA.md) by replying to the CLA Assistant comment with:
  ```text
  I have read the CLA Document and I hereby sign the CLA
  ```

---

## 2. Running Checks Locally

Requires **Node.js 22+ LTS**:

```bash
npm run version:check
npm run typecheck
npm run test:cov
npm run smoke
npm run test:e2e
```

---

## 3. Branch & Pull Request Workflow

1. Create a topic branch from `main` (e.g. `feat/my-change` or `fix/my-fix`).
2. Use Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `test(scope): ...`).
3. Open a Pull Request targeting **`main`** and wait for all CI, CLA, and CodeQL status checks to pass before merging.
