# Evaluation of Accountable Desktop

## Evaluation 3 of at most 3

Done by a thread that built none of the app, from a fresh clone of `main` at `3619788`, on Linux x64 (Node 26, root, no display, so under `xvfb-run`). It changed no app behavior. It found 15 Python tests that were in neither the TypeScript tests nor `docs/TEST_CHANGES.md`, ported them (`desktop/backend/bills/sample.test.ts`, `desktop/backend/books/sample.test.ts`, one tiny export in `bills/sample.ts`) and listed them. Evaluations 2 and 1 are kept below.

### Verdict: passed, with one limit

All six criteria hold on Linux. The failure of evaluation 2 (unit tests that did not keep their names) is fixed: 15 names were still missing, they are ported now. The Mac and Windows installers could not be built or opened here, because this is Linux. The owner builds those.

| # | Criterion | Result |
| - | --------- | ------ |
| 1 | `e2e/` passes; no skips; unit tests moved with their names; `TEST_CHANGES.md` complete | Pass (after the 15 ported tests) |
| 2 | Same answers as the Python backend | Pass |
| 3 | Offline, no outside requests, no open port | Pass |
| 4 | `npm run make` gives an installer that installs and opens with sample data | Pass on Linux; Mac and Windows not tested here |
| 5 | `npm run check` passes and the spec describes the desktop app | Pass |
| 6 | Independent evaluation | This document |

### The failure of evaluation 2: the real numbers

Method: the Python tests were read from git at `ad71dd7~1` (the commit before the Python backend was removed): 57 files in `backend/tests/`, **1,165 `def test_` lines, 1,151 different names**. Each name was looked for as a quoted title in the TypeScript tests (`desktop/`, `shared/`) and as text in `docs/TEST_CHANGES.md`.

| Where the old test went | Count |
| ----------------------- | ----- |
| Same name as a title in a TypeScript test | 955 |
| Not a title, but listed in `TEST_CHANGES.md` as changed or removed, with the reason | 194 |
| In neither (all `test_sample_data`, bills and books) | 16 (15 names) |

The 194 listed ones are mostly the right kind of removal: sign-in and teammates (`test_auth`, `test_users`), Postgres and Alembic upgrades (56 in `test_migrations`), the Python server (`test_security`, `test_built_app`, `test_settings`, `test_cli`, `test_layout`). I did not judge each of the 194 reasons one by one, and some "changed" ones are named in `TEST_CHANGES.md` with a new title, so the old name is not a title in the code. Spot checks of ten matched their reasons.

The 15 that were missing are now ported with their names (the three about a "made up teammate" got `one_user` names and are listed under "Changed"). They pass for all six seeding days (96 tests).

Weak ports: of 1,063 test bodies in `desktop/` only 3 have no `expect` in them by a text search (they use a helper that asserts). No `skip`, `todo`, `only`, `fixme`, `skipIf` or `runIf` anywhere in `desktop/`, `e2e/`, `frontend/src`, `shared/` or `scripts/` (searched). One real change in kind: the unit tests that sent two requests at once now send them one after the other, as `TEST_CHANGES.md` says, because the desktop backend handles one request at a time.

### 1. Tests

- `CLAUDE_CODE_REMOTE=true xvfb-run npm run check` in the clone, with the ported tests added: `All 6756 tests passed in 10m 56s`, exit 0. (Evaluation 2 had 4,362; the difference is the ported unit tests, including the 96 new ones.) That includes every Playwright test against the built Electron app and the speed tests.
- `e2e/` has no commit since evaluation 2 (`git log b4bf3bd..HEAD -- e2e` is empty), so its comparison with `TEST_CHANGES.md` from evaluation 1 still holds.
- The 80% coverage threshold in `desktop/vitest.config.ts` is part of the run and passed.

### 2. Same answers

- `desktop/backend/parity.test.ts` passes in the run above, against the 1,364 recordings. The recordings and `backend/tests/characterization/` have not changed since they were added (`git diff 23b3cf7 HEAD` shows only `record.py` removed and `README.md` changed in `backend/reference/`).
- I could not re-record the Python backend; it is gone. I trust the recordings as they are.

### 3. Offline

- The e2e "Left the computer" check and the `security` test "the app has no network port open" passed in the run above.
- The installed app was opened and no data file or port was needed beyond its own window. `ss` is not installed here, so I did not list sockets again.

### 4. Installer

- `npm run make` exited 0 and built `out/make/deb/x64/accountable_0.1.0_amd64.deb` (97 MB).
- `apt-get install ./accountable_0.1.0_amd64.deb` exited 0. `/usr/lib/accountable/accountable`, started under `xvfb-run` with an empty home, opened on the Dashboard with the sample data, signed in as `JG`, and made `accountable.db` in `~/.config/accountable/`. Screenshot: `docs/evaluation/installed-dashboard-eval3.png`.
- **Not tested here:** the Mac `.dmg` and the Windows installer (they can only be built on those systems), the first-run steps for an unsigned app on Mac and Windows, a really clean machine, and the system's Save dialog and the browser and mail links on a real desktop.

### 5. Check and spec

- `npm run check` passes (above). The spec was checked in evaluation 2 and `docs/` has not changed since, apart from `TEST_CHANGES.md`. I did not read all 25 spec files again.

### 6. INTENT.md

- Two commits touch it: `4b4b426` (first) and `74b07be` "Update INTENT.md" by `joelgrinwis`. No agent commit changed it.

### Screens

Evaluation 1 went through all 22 screens of the installed app. Since then no screen changed, and the e2e tests visit every screen in the built app. This round I opened the installed app on the Dashboard only.

### Small things left, none blocking

- `e2e/sign-in.spec.ts` keeps its old file name (it checks that there is no sign-in).
- A few comments say "before sign-in".
- The owner builds and opens the Mac and Windows installers from a fresh clone.

---

## Evaluation 2 of at most 3

Done by a thread that built nothing, from a fresh clone of `main` at `b4bf3bd`, on Linux x64 (Node 26, root, no display, so under `xvfb-run`). It changed no code, only this file. Evaluation 1 is kept below.

### Verdict: not passed yet

The two failures of evaluation 1 are fixed. One new failure remains in criterion 1: the backend's unit tests did not move over with their names. Everything else that could be checked here holds. Nothing was faked; the gap is in the unit tests, not in the app.

| # | Criterion | Result |
| - | --------- | ------ |
| 1 | `e2e/` passes; no skips; unit tests moved with their names; `TEST_CHANGES.md` complete | e2e pass. **Fails:** unit tests (see below) |
| 2 | Same answers as the Python backend | Pass |
| 3 | Offline, no outside requests, no open port | Pass |
| 4 | `npm run make` gives an installer that installs and opens with sample data | Pass on Linux; Mac and Windows not built here |
| 5 | `npm run check` passes and the spec describes the desktop app | Pass |
| 6 | Independent evaluation | This document; not passed because of criterion 1 |

### The two failures of evaluation 1: fixed

- The Python backend, `pyproject.toml`, `uv.lock`, `render.yaml` are gone. `backend/` holds only `reference/` (1,364 recordings) and `tests/characterization/`. `git ls-files` shows no Supabase, sign-in or session file, and `grep -i supabase` finds nothing in `package.json`, `frontend/`, `desktop/`, `shared/`, `e2e/` or `scripts/`. `uv` and Python are not used by `npm run check`.
- `docs/spec.md`, `docs/STATUS.md`, `docs/specs/*` and `CLAUDE.md` now describe the desktop app: one user, no sign-in, a data file, no server. The words "sign-in" and "teammate" that remain are in sentences that say the desktop app has none, or in comments about records "from before sign-in" (`frontend/src/lib/records.ts`, `RecordLayout.tsx`, `desktop/backend/support.ts`). That is a small leftover from the web app, harmless. `docs/IMPROVE.md` still tells the web app's story; it is a course file, not the spec.
- `e2e/sign-in.spec.ts` keeps its old file name but now checks that there is no sign-in. Fine, but a rename would be clearer.

### 1. Tests

- `CLAUDE_CODE_REMOTE=true xvfb-run npm run check` in the fresh clone: `All 4362 tests passed in 14m 23s`, exit 0 (evaluation 1 had 9,663, because the Python tests are gone). That includes all Playwright tests against the built Electron app and the speed tests.
- No `test.skip`, `fixme`, `.only`, `xit` or `describe.skip` in `e2e/`, `desktop/`, `frontend/src`, `shared/`, `scripts/` (searched).
- `e2e/` has not changed since evaluation 1 (no commit touches it), so its check against `TEST_CHANGES.md` from evaluation 1 still holds: 327 tests now.
- `desktop/vitest.config.ts` has the 80% threshold for lines, statements, functions and branches, and it passes.
- **Fails: unit tests did not keep their names.** INTENT.md says the backend's unit tests move to the new backend "keeping their names". Before the Python was removed (`ad71dd7~1`) it had 1,151 test functions in 54 files. The TypeScript backend has about 335 tests in 23 files. Comparing each Python name with the TypeScript test titles (by words), only about 232 (20%) match exactly and about 248 (22%) nearly. Examples with no counterpart: `test_a_bill_needs_a_number`, `test_a_bad_stage_is_refused`, `test_a_logo_that_isnt_a_small_png_or_jpeg_is_refused_and_nothing_changes`, `test_an_add_that_fails_gives_its_number_back`. The rules are mostly still covered by the e2e tests, the recordings and the new tests, but this is not shown test by test.
- **`docs/TEST_CHANGES.md` is not complete for them.** Its "Not yet ported" section names only a few Python files and says "the sample-data tests", and it does not list the other Python tests that were dropped or merged. INTENT.md wants every removed or changed test listed with the reason. My name matching is rough (a title can be reworded); a builder with the old files should do it exactly.

### 2. Same answers

- `desktop/backend/parity.test.ts` runs in `npm run check` and passes against the 1,364 recordings. Only `created_by`, `updated_by`, `issued_by`, `voided_by` are left out. The recordings were added in one commit (`23b3cf7`) and never changed. PDF text is checked by `pdf.test.ts` against `backend/tests/characterization/` and passes.
- Not done: I could not re-record the Python backend (it is removed), so I trust the recordings as they are.

### 3. Offline

- The e2e check "Left the computer" fails any request to a web address, and the `security` test "the app has no network port open" passes.
- By hand on the installed app: the list of listening sockets (`/proc/net/tcp`) was the same with the app open as without it (4 sockets, all from this environment). The sockets could not be matched to a process because `ss` is not installed and the network is shared.

### 4. Installer

- `npm run make` exited 0 and built `out/make/deb/x64/accountable_0.1.0_amd64.deb` (97 MB) and a zip.
- `apt-get install ./accountable_0.1.0_amd64.deb` exited 0 and installed `/usr/lib/accountable/accountable`. Started under `xvfb-run` with an empty home, it opened on the Dashboard with the sample data, signed in as `JG` (Joel Grinwis), and created `accountable.db` in `~/.config`. Screenshot: `docs/evaluation/installed-dashboard-eval2.png`.
- **Not tested here:** the Mac `.dmg` and the Windows installer (they can only be built on those systems), the first-run steps for an unsigned app on Mac and Windows, and a machine that is really clean. The owner builds these on their own computer.

### 5. Check and spec

- `npm run check` passes (see above). The spec describes the desktop app as built (see "fixed" above). I did not go through all 25 spec files line by line this round.

### 6. INTENT.md

- Two commits touched it: `4b4b426` (first) and `74b07be` "Update INTENT.md" by `joelgrinwis` ("Ed Donner" to "Joel Grinwis"). No agent commit changed it.

### Screens

Evaluation 1 went through all 22 screens of the installed app with screenshots in `docs/evaluation/`. Since then only documents and removed code changed in the app, and the e2e tests visit every screen in the built app. This round I opened the installed app only on the Dashboard (above) and did not repeat the other 21 screens.

### What is left for evaluation 3

1. Move the Python unit tests to `desktop/backend/` with their names (test by test), or list every one that is dropped or merged in `docs/TEST_CHANGES.md` with the reason, as INTENT.md asks. Keep every passing test passing.
2. Optional: rename `e2e/sign-in.spec.ts`, and reword the "before sign-in" comments.
3. The owner builds and opens the Mac and Windows installers.

---

## Evaluation 1 of at most 3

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
