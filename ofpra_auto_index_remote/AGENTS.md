# OFPRA Debug Playbook

This repo customizes the OFPRA archives website, including Monocle/Binocle pages behind authentication. Future agents working here should prefer live inspection over CSS guesswork.

## First Principle

- For OFPRA UI bugs, especially dark mode and Monocle toolbar issues, inspect the live page before changing CSS.
- The site often redefines CSS variables locally on components like `.monocle-Toolbar`, so root-level variable changes can behave differently than expected.

## MCP Setup

For a new machine or fresh VS Code install:

1. Install the Codex CLI MCP server for Chrome DevTools:
   `codex mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest`
2. Confirm it exists in CLI:
   `codex mcp list`
3. This alone is not enough for the VS Code workspace MCP list.
4. The workspace MCP config lives in [`.vscode/mcp.json`](./.vscode/mcp.json).
5. Ensure both servers are present there:
   - `chrome-devtools`
   - `playwright`
6. `chrome-devtools` needs isolated env vars to avoid npm cache permission issues:
   - `HOME=/tmp/chrome-devtools-mcp-home`
   - `npm_config_cache=/tmp/chrome-devtools-mcp-npm-cache`
7. `playwright` uses:
   - `HOME=/tmp/playwright-mcp-home`
8. After editing `.vscode/mcp.json`, run `Developer: Reload Window` in VS Code.

## Important Distinction

- `codex mcp` configures the Codex CLI.
- VS Code’s visible MCP server list for this workspace comes from [`.vscode/mcp.json`](./.vscode/mcp.json).
- If a server appears in `codex mcp list` but not in VS Code, check `.vscode/mcp.json` first.

## Live Debug Workflow

When the user asks to debug the OFPRA site:

1. Prefer Playwright or Chrome DevTools MCP over plain web fetches.
2. The website may return `Access Denied` to direct web fetches, even when browser automation works.
3. If login is required, open or reuse a real browser tab and let the human log in manually.
4. Ask the user to reply with `connecté` after authentication.
5. Once authenticated, inspect the already open tab instead of trying to re-open pages from scratch.

## Playwright Quirk In This Project

- Playwright may fail with:
  `ENOENT: no such file or directory, mkdir '/.playwright-mcp'`
- This is not fixed by changing repo-local folder permissions alone.
- Work around it by reusing already open tabs whenever possible.
- If `browser_navigate` fails, use `browser_evaluate` with:
  `window.location.href = '...'`
  from the current page instead of opening a fresh page.
- Avoid unnecessary new tabs once an authenticated OFPRA tab exists.

## Authentication Strategy

- Do not try to automate user login unless explicitly requested.
- Let the user authenticate in the live browser window.
- After login, inspect the current tab immediately.
- Useful authenticated destinations:
  - `/espace-perso/classeur`
  - direct `ark:/.../daogrp/...` notice pages

## Monocle Inspection Strategy

For toolbar, icon, panel, or button bugs:

1. Inspect computed styles on the exact failing element.
2. Also inspect computed values of related CSS variables on:
   - `:root`
   - the component itself
   - the nearest Monocle container such as `.monocle-Toolbar`
3. Search loaded stylesheets for the variable name to find local overrides.
4. Monocle frequently rebinds variables on component scopes. Example:
   `.monocle-Toolbar` locally overrides `--monocle-buttonComplementaryColor`.
5. Fix the narrowest scope that matches the issue, not the whole theme, unless the issue is truly global.

## Proven OFPRA/Monocle Example

For the dark-mode toolbar icon issue:

- The title `.monocle-Title` was correct.
- The navigation buttons were still dark because `.monocle-Toolbar` locally redefined:
  - `--monocle-grayLighterColor`
  - `--monocle-uiComplementaryColor`
  - `--monocle-buttonComplementaryColor`
- The correct fix was to override those variables on `.monocle-Toolbar`, `.monocle-Toolbar--row`, `.monocle-TabBar`, and `.monocle-TabPanel-header`, not just on `:root`.

## Button Styling Rule

- Do not overload semantic variants casually.
- If an injected extension button has a special purpose, give it a dedicated class instead of reusing a broad variant like `secondary`.
- Example in this repo:
  - `Save for Training` should use a dedicated `training` variant, not the generic success-green `secondary` variant.

## Fast Checklist Before Editing CSS

- Is the issue on a Monocle page or the surrounding OFPRA site chrome?
- Is the bad color coming from a root variable or a component-local variable?
- Is the user logged in and are we inspecting the real page state?
- Can the fix be scoped to the problematic Monocle container?
- If using Playwright, can we reuse the already open authenticated tab?

## Files To Check First

- [inject.css](./inject.css)
- [theme.css](./theme.css)
- [theme-manager.js](./theme-manager.js)
- [content.js](./content.js)
- [`.vscode/mcp.json`](./.vscode/mcp.json)
