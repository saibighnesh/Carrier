# Contributing to Carrier

Thanks for your interest in contributing to Carrier! This document covers the basics you need to get started.

## Getting Started

Carrier ships as a single self-contained `index.html`, with **no runtime dependencies and no `npm install`** — `package.json` declares no dependencies at all. `index.html` is assembled from `src/` by a zero-dependency Node build (no bundler to install).

1. **Clone the repo**

   ```bash
   git clone https://github.com/saibighnesh/Carrier.git
   cd Carrier
   ```

2. **Open `index.html`** in any modern browser — that's it, the app is running.

3. **Edit `src/`, not `index.html`.** The app's JavaScript lives as ordered fragment files in `src/app/` (one per section, numbered `00..NN`, concatenated in order by the build) and `src/index.template.html` is the HTML + CSS shell. `index.html` is a committed build artifact — run `npm run build` (`node build.mjs`) to regenerate it, and commit the result. `npm test` rebuilds automatically before running; `npm run build:check` fails if the committed `index.html` is out of sync with `src/`.

## Running Tests

The test suite runs in Node.js (v18+):

```bash
npm test        # or: node test/run.mjs
```

The repo pins Node via [`.nvmrc`](.nvmrc) (Node 22, matching CI) — run `nvm use` to switch to it.

`test/run.mjs` runs every `test/*.mjs` suite and exits non-zero on any failure; it's exactly what CI runs. The suites are plain Node scripts using `node:assert` — there's no test framework to install.

Individual test files can be run directly:

```bash
node test/dense.mjs
node test/pwscore.mjs
```

Or pass name filters to the runner to run just the matching suites (a word that matches nothing exits non-zero):

```bash
npm test -- theme contrast   # runs theme.mjs and contrast.mjs
```

## Commit Messages

We follow [Conventional Commits](https://www.conventionalcommits.org/):

| Prefix     | Use for                                |
|------------|----------------------------------------|
| `fix:`     | Bug fixes                              |
| `feat:`    | New features                           |
| `perf:`    | Performance improvements               |
| `style:`   | CSS / visual-only changes              |
| `a11y:`    | Accessibility improvements             |
| `refactor:`| Code restructuring without behavior change |
| `test:`    | Adding or updating tests               |
| `docs:`    | Documentation changes                  |
| `ci:`      | CI / GitHub Actions workflow changes   |
| `chore:`   | Maintenance (deps, config, tooling)    |

**Examples:** `fix: guard unpack() against truncated encrypted body` — or with an optional scope in parentheses, `perf(chunks): hoist chunkDataCount() out of the render loop`.

## Branch Naming

Use a prefix matching the commit type:

```
fix/short-description
feat/short-description
perf/short-description
docs/short-description
test/short-description
style/short-description
a11y/short-description
refactor/short-description
ci/short-description
chore/short-description
```

## Pull Requests

1. Branch off `main`
2. Keep changes focused — one fix or feature per PR
3. Reference any related issue in the PR body (`Fixes #123`)
4. Make sure `node test/run.mjs` passes before opening
5. Ensure git commit author name and email match your GitHub account for proper contributor attribution
6. Delete your branch once the PR is merged (GitHub offers this on the merged PR) to keep the branch list tidy

## Continuous Integration

Pushes and pull requests that touch `index.html`, `src/**`, `build.mjs`, `test/**`, or the workflow file run the build-sync check (`node build.mjs --check`) and the test suite automatically on **Node 22** via GitHub Actions. Docs-only changes don't trigger a run, and pushing again before a run finishes cancels the superseded one. Make sure the check is green before merging. You can also launch the workflow on demand from the repository's **Actions** tab (`workflow_dispatch`).

## Code Style

- **No external dependencies.** Carrier ships as a single self-contained HTML file.
- **Formatting.** The repo ships an [`.editorconfig`](.editorconfig) (UTF-8, LF line endings, final newline, 2-space indent) — use an editor that respects it so diffs stay about the change, not whitespace.
- **Preserve existing comments.** Many inline comments explain non-obvious decisions — keep them unless the code they describe is changing.
- **Accessibility matters.** Every interactive element needs an explicit accessible name (via `aria-label` or visible text), a keyboard navigation path, and a high-contrast `:focus-visible` outline style. Dynamic toggles, disclosure controls, custom file picker triggers, and action/reset/copy/paste buttons (e.g. `#copyAll`, `#copyNext`, `#copyRest`, `#resetSent`, `#saveTxt`, `#autofit`, `#recvAnother`, `#copyMissing`, `#pasteInbox`, `#loadTxt`, `#save`, `.copyone`) must explicitly declare their controlled targets via `aria-controls` (supporting multi-target ID lists where an action clears, updates, loads, or resets multiple regions) alongside `aria-pressed` or `aria-expanded`. Dynamic status and warning notices must declare `aria-live` for timely screen reader announcements. Range sliders must specify `aria-valuetext` for formatted value readouts, and inputs with companion status, errors, or truncation warnings must associate them via space-separated `aria-describedby` IDs. Inputs with validation alerts must connect error containers via `aria-errormessage`, and all form inputs must maintain distinct `:focus-visible` outline rings. Interactive buttons, toggles, preset pills, navigation tabs, drop zones, and link buttons (`.btn`, `.pwtoggle`, `.copyone`, `.linkbtn`, `.preset`, `.modes button`, `.skip-link`, `.drop`) must provide immediate `:active` tactile press feedback with subtle scale transforms.
- **Test what you change.** If you touch encoding, chunking, or crypto logic, add or update a test in `test/`.

## Questions

Have a question or an idea? [Open an issue](https://github.com/saibighnesh/Carrier/issues/new/choose) using the bug or feature template. For anything security-related, see below.

## Security Vulnerabilities

Please do not open public issues for security vulnerabilities. Instead, refer to [SECURITY.md](SECURITY.md) for instructions on responsible disclosure.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).

