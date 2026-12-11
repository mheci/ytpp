# Contributing to YTPP — Prism for YouTube

Contributions, bug reports, new YouTube element rules, and pull requests are warmly welcome!

## Development Setup

1. Clone the repository and install dependencies (Node 22+ recommended):
   ```bash
   git clone https://github.com/mheci/ytpp.git
   cd ytpp
   npm ci
   ```

2. Run verification checks before and after editing:
   ```bash
   npm run typecheck     # Strict TypeScript (noUncheckedIndexedAccess: true)
   npm test              # Full Vitest suite
   npm run build         # Build dist/firefox/
   npm run lint:ext      # web-ext lint (unlisted/self-hosted)
   ```

3. Load locally in Firefox:
   ```bash
   npm run run:firefox
   ```
   Or open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist/firefox/manifest.json`.

## Coding & Security Standards

- **TypeScript Strictness**: All code must compile cleanly under `strict: true` and `noUncheckedIndexedAccess: true`.
- **Zero Unsafe DOM/Eval Sinks**: Never use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, `eval`, `new Function`, or `document.write`. Use `@shared/dom` (`el`, `svgEl`, `createShadowHost`, `clearChildren`) or Preact JSX.
- **Zero External Network Assets**: Keep UI 100% self-contained offline (no external font or CDN links).
- **Zero Secrets**: Never commit `.env` files, AMO API keys, or personal SponsorBlock user IDs.
- **Tests**: Add Vitest unit tests under `tests/` for every new feature or bug fix.

## Pull Request Process

1. Create a descriptive branch (`feat/...` or `fix/...`).
2. Ensure `npm run typecheck`, `npm test`, `npm run build`, and `npm run lint:ext` all pass.
3. Open a Pull Request filling out the PR checklist template.
