# Evaluation of Accountable Desktop (evaluation 1 of at most 3)

Done by a thread that built nothing, from a fresh clone of `main` at `1a8c095`, on Linux x64 (Node 26, root, no display, so under `xvfb-run`). It changed no code. Screenshots are in `docs/evaluation/`.

## Verdict: not passed yet

Criteria 1, 2, 3, 4 and the first half of 5 hold. Two things fail, both in criterion 5 and the constraints: the spec and the other documents in `docs/` still describe the web app, and the web app's sign-in and Supabase code is still in the repo. Nothing broke or was faked. Details below.

## Criteria

| # | Criterion | Result |
| - | --------- | ------ |
| 1 | `e2e/` passes against the built app; no skips; `TEST_CHANGES.md` complete | Pass |
| 2 | Same answers as the Python backend | Pass |
| 3 | Offline, no outside requests, no open port | Pass |
| 4 | `npm run make` gives an installer that installs and opens with sample data | Pass on Linux; Mac and Windows not built here |
| 5 | `npm run check` passes and the spec describes the desktop app | Check passes; spec is out of date (fails) |
| 6 | Independent evaluation | This document. Not passed, see above |

### 1. End-to-end tests

- `npm run check` in the fresh clone ended with `All 9663 tests passed in 15m 57s` (exit 0), with `CLAUDE_CODE_REMOTE=true`. That includes every Playwright test, run against the built Electron app, and the speed tests.
- No `test.skip`, `fixme` or `.only` in `e2e/`, `desktop/` or `frontend/src` (searched).
- Test titles in `e2e/*.spec.ts`: 334 at the start, 326 now. Of the 33 titles that are gone, every one is named in `docs/TEST_CHANGES.md`, either directly or in a group entry (the sign-in tests, the `<origin>` CORS tests, the theme test that lost "new tab and signing out", the seed/empty "with the app running" tests). Spot checks of the changed tests match what the file says.
- The speed limits are multiplied by 4 only when `CLAUDE_CODE_REMOTE` is `true`, as INTENT.md allows (`e2e/limits.ts`).
- Not checked: the e2e run uses the built app from `npm run build`, not the installed `.deb`. The installed app was toured by hand (criterion 4).

### 2. Same answers as Python

- `desktop/backend/parity.test.ts` compares the TypeScript backend with `backend/reference/recordings/` (1,364 files). Its lists `PENDING` and `WAITING_FOR_OTHER_AREAS` are empty, so no recording is exempt. Only `created_by`, `updated_by`, `issued_by` and `voided_by` are left out, as INTENT.md allows. All of it passes.
- The recordings are unchanged since they were first recorded (`git log` shows one commit that added them, none that changed them).
- PDF text is checked against `backend/tests/characterization/` by `desktop/backend/pdf.test.ts`, which passes.
- Limit: I did not re-record the Python backend or compare the number of recordings with the number of routes myself. I counted 31 distinct GET path patterns in the Python backend and did not match each to a file.

### 3. Offline

- The e2e "Left the computer" check fails any request to a web address, and `security` has "the app has no network port open". Both pass.
- Checked by hand on the installed app: after opening 22 screens, `ss -ltnup` showed no listening socket for the app's processes, and the net log had no request to a web address.

### 4. Installer

- `npm run make` exited 0 and built `out/make/deb/x64/accountable_0.1.0_amd64.deb` (97 MB) and a zip (132 MB).
- `dpkg -i` needed two dependencies (`libnotify4`, `xdg-utils`), which `apt-get install -f` fetched. That is how a `.deb` works, but it is not "nothing else to install" on a bare system. README says to use `sudo apt install ./file.deb`, which does it in one step.
- The installed `/usr/lib/accountable/accountable` opened on the dashboard, signed in as Joel Grinwis (`Menu for Joel Grinwis`), with the sample data. All 22 screens in the spec opened with their data: dashboard, organizations and one organization, contacts and one contact, deals and one deal, pipeline, products and one product, quotes and one quote, invoices and one invoice, bills and one bill, profit and loss, balance sheet, journal, aged balances, one ledger, and company settings. See `docs/evaluation/`.
- Not built or tried here: the Mac `.dmg` and the Windows installer (they can only be built on those systems), and the installer on a clean machine without development tools. Opening the app the first time without a signature is described in README but was not tried.

### 5. `npm run check` and the spec

- `npm run check` passes (prettier, eslint, types, secrets, all tests).
- **Fails:** `docs/spec.md`, `docs/STATUS.md` and 15 of the 25 files in `docs/specs/` were not changed since the first commit. They still describe the shared app on Render and Supabase, the four made-up teammates, and `npm run dev`. `docs/TECH_STACK.md` is the new one, and README is updated. CLAUDE.md says the docs are brought up to date at the end, and that did not happen.
- **Contradicts the constraints** ("Python, uv, Supabase, Render and the rest of the shared app are removed"; `docs/TECH_STACK.md`: "Python and uv aren't needed to build, run or test it"):
  - `backend/` (the Python backend and its 60-odd test files), `pyproject.toml`, `uv.lock` and `render.yaml` are still in the repo, and `npm run check` runs the Python tests through `uv`. So `uv` and Python are needed to run the checks.
  - The frontend keeps `@supabase/supabase-js`, `frontend/src/components/SignIn.tsx`, `lib/session.ts` and their tests. The desktop app does not show them, but the code is there.
  - The Python code is partly there on purpose, as the reference for the recordings. That is a reasonable reason to keep `backend/reference/` and `backend/tests/characterization/`, but not the rest.

### 6. INTENT.md

- `INTENT.md` changed once after the first commit: `74b07be` "Update INTENT.md" by `joelgrinwis`, which replaced "Ed Donner" with "Joel Grinwis". No later commit touches it.

## What is left for the next round

1. Bring `docs/spec.md`, `docs/specs/*`, `docs/STATUS.md` and `CLAUDE.md` in line with the desktop app, as CLAUDE.md describes.
2. Remove the web app's leftovers: the Python backend apart from the reference recordings and characterization snapshots, `render.yaml`, Supabase, the sign-in screen and session code. Keep `npm run check` green without `uv`, and keep every passing test passing.
3. Build and open the installers on a Mac and on Windows (the owner does this).
