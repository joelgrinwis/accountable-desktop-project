# Accountable Desktop

SIDENOTE: this repo is part of a course by Ed Donner. If the student needs help, read `README.md`

Accountable Desktop is an Electron desktop app, converted from the Accountable web app. It runs one person's small business, sales and money: organizations, contacts, deals and the pipeline, products, quotes, invoices, bills and the books. It's a React and Vite frontend in `frontend/` and a TypeScript backend in `desktop/backend/`, with SQLite in one data file, and the Electron shell in `desktop/`. There is no Python, no server and no sign-in. `backend/` holds only the recorded answers and PDF texts that the parity tests compare against.

## Read first

- `INTENT.md`: the desktop app, what changes from the web app, and the success criteria. It comes before anything else here
- `docs/TECH_STACK.md`: the desktop app's stack
- `docs/spec.md`: what the app does today, with the detail in `docs/specs/`. The desktop app keeps all of it apart from what `INTENT.md` changes. Read only the area files your work touches
- `docs/STANDARDS.md`: how code is written here
- `docs/STATUS.md`: how to run the app and the tests today

## How to work

- Start from `main`, and commit and push your branch as you go, so nothing is lost if your session stops.
- Until the desktop app is finished, tests of parts not yet built can fail. No test that passes on `main` may fail on your branch.
- Before you finish, have the reviewer subagent review your branch against `main`, and fix its Important findings.
- When your work is finished, merge `main` into your branch and run the checks again. Then open a pull request into `main`, and merge it yourself with `git merge` and `git push origin main`. The owner wants every thread to merge its own finished work into `main` this way, without waiting for anyone.
- Leave `docs/` until the app is finished, apart from `docs/TEST_CHANGES.md`. Then bring the spec, `docs/STATUS.md`, `docs/TECH_STACK.md` and this file up to date.

## Checks and tests

- `npm run check` runs the formatting, lint, type and secrets checks and every test. `npm run check:quick` leaves out the end-to-end tests, and `npm run format` fixes the formatting.
- Pytest and Playwright refuse to start on their own, because `npm test` sets up their databases. To run chosen end-to-end tests, use `npm run e2e -- e2e/settings.spec.ts`.
- Fix the code, not the rules: no disable comments, ignores or loosened settings.
- In an end-to-end test, wait for the exact thing the next step needs, never for the page to load or the network to go quiet.
- A full run takes several minutes, so run it in the background and wait for it. When a test fails, read its report in `playwright-report/` before you run it again.
- Stop every app and server you start, by its process ID, never by name.
