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

## Ollama Local Provider

- The extension can index with a local Ollama vision model (`src/providers/ollama.js`). Full setup, verification commands and troubleshooting: [docs/ollama-provider.md](./docs/ollama-provider.md).
- Ollama answers `HTTP 403` with an **empty body** to any request whose `Origin` is not in `OLLAMA_ORIGINS`. A Chrome extension sends `Origin: chrome-extension://<id>`, so the extension is blocked until that origin is allowed. Chrome `host_permissions` do not help here: the refusal is server-side.
- On this machine (macOS, Ollama.app): the env is set with `launchctl setenv OLLAMA_ORIGINS "chrome-extension://<id>"` and persisted by `~/Library/LaunchAgents/local.ollama-origins.plist`. Ollama.app has no native origins setting (checked on 0.33.3).
- The unpacked extension ID is derived from the folder path. `/Users/Shared/www/chrome_ofpra/ofpra_auto_index_remote` gives `nohimjfhhjikdickomacaiidcjehpadf`; moving the folder or packing the extension changes it and brings the 403 back (update the plist and the live env).
- After changing the env, relaunch Ollama.app fully: `kill -TERM "$(pgrep -x Ollama)"; sleep 2; open -a Ollama`. AppleScript `quit` is refused by the app, and `open -a` alone only focuses the running instance.
- Verify with the real origin, never bare curl/Node (those send no `Origin` and always pass):
  `curl -s -o /dev/null -w "%{http_code}" -H "Origin: chrome-extension://<id>" -X POST -d '{"model":"x"}' http://127.0.0.1:11434/api/show` -> `200` (or `404` if the model is not pulled), `403` means origins are still wrong.
- `Test Connection` in the options page uses `POST /api/show` on purpose so an origins problem shows up there instead of mid-indexing.
- Ollama does not flag every image model as `vision` (`deepseek-ocr` reports `["completion"]`), so vision detection is "`vision` declared or name/family contains `ocr`". OCR models transcribe perfectly with their own prompts (`deepseek-ocr` + "Free OCR." = verbatim page in 3 s) but cannot run the indexing prompt + JSON schema.
- Second local provider `ollama-ocr` ("Ollama OCR + LLM"): OCR model transcribes, then an "interpreter" model (the provider's selected model) structures the transcription, with or without the image. Both providers share `src/providers/ollama-shared.js`. Measured 2026-09-06: with a clean transcription every interpreter reads the page right — the 12B's earlier misreadings came from its vision path; best footprint/speed is `gemma4:e4b-mlx`, text-only, thinking off (9.8 s incl. OCR). The interpreter needs no vision in text mode, so text-only models qualify. Default OCR model is `glm-ocr:bf16` (2.2 GB): on a real OFPRA scan it read the typed text almost verbatim while `deepseek-ocr` looped at every resolution and prompt (fine on clean typed pages only). The OCR step gets a 2200 px image (1500 px loses handwriting). The 4096-token OCR cap is a loop guard, not a size limit — do not raise it; looping output is detected (`describeDegenerateOcr`, `trimRepeatedTail`) and rejected or trimmed. Handwritten cursive is not reliably read by any local model tested (glm-ocr, gemma4 e4b/26b, qwen3.8:27b, mistral-small3.1:24b each get different fields right); hosted providers or human review remain necessary for handwriting-heavy pages. The bare `qwen3-vl` tags (8b/30b) are the Thinking variants and ignore `think:false` in Ollama 0.33.3 — everything lands in `message.thinking`, content stays empty; the shared parser reports this explicitly. Use **`qwen3-vl:8b-instruct`**: best handwriting reader measured (10/14 key strings at 2200 px, 28 s, 6 GB), now the default OCR model and the default model of the direct provider; best sober config on a handwritten page is OCR `qwen3-vl:8b-instruct` -> interpreter `gemma4:e4b` text-only (22 s, ~17 GB); best single-shot is direct vision with `qwen3-vl:32b-instruct` (~90 s, ~29 GB resident). Three tiers and their numbers are in the doc.
- Every Ollama call pins `num_ctx` (32k interpreter/direct, 16k OCR). Without it Ollama sizes the context from VRAM (262k on a 52 GB Mac) and an 8B model's KV cache takes ~45 GB, starving the next model (Metal "Insufficient Memory"). Do not remove it. Settings are declared once in `providers["ollama-ocr"].settings` and rendered by both the options page and the toolbar; "model"-type settings take their list from discovery (`catalogKey`).
- Do not "fix" a 5-minute Ollama extraction by raising the 300 s timeout: Chrome kills an MV3 service-worker request after 5 minutes regardless. The observed cause was runaway thinking (`gemma4:12b-mlx`: 25k tokens in 5 min, see `speculative decode stats` in `~/.ollama/logs/server.log`).
- Thinking is a per-provider setting (`providerOptions.ollama.thinking`: `off` default / `on` 8k budget / `on-large` 16k), never hardcoded. Measured 2026-09-05 on one synthetic page: `gemma4:e4b-mlx` + thinking On is the best speed/accuracy (22 s, every field right); `qwen3.8:27b` + On is as accurate at ~2 min; `gemma4:12b` misreads the page at any precision (nvfp4 and bf16 alike) and its thinking needs 8-10k+ tokens — raising the budget is not the lever, the model is. `num_predict` caps thinking + answer together; Ollama has no separate thinking budget. Details and numbers in [docs/ollama-provider.md](./docs/ollama-provider.md).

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
- [docs/ollama-provider.md](./docs/ollama-provider.md) for anything Ollama / local model related
