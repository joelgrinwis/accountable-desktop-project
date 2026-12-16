# Intent: Accountable Desktop

The fixed user of the Desktop app is named: Joel Grinwis

## Problem

Accountable is a web app. To use it, a business needs a server, a Supabase project and an internet connection. A small business that wants its sales and its books on its own computer has no simple way to use it.

## Proposed outcome

Accountable Desktop is Accountable as a desktop app for Mac, Windows and Linux. It does everything Accountable does on the user's own computer, with no server, no account and no internet connection. It should feel like a real desktop app that's a pleasure to use every day.

- It opens on the dashboard, signed in as the user named above, with no sign-in, no sign-out and no made-up teammates. This person added every record, including the sample data.
- Its data is a SQLite file in the usual folder for app data. The menu can start again from the sample data or start empty, after a warning.
- PDFs are saved with the system's Save dialog, and links open in the system's browser or mail app.
- It installs with the usual installer for each system, with nothing else to install first.

## Constraints

- The stack in `docs/TECH_STACK.md`. Python, uv, Supabase, Render and the rest of the shared app are removed.
- The installers aren't signed. `README.md` says how to open the app the first time.
- Not in this version: more than one user, importing data from Accountable, syncing, automatic updates or any AI feature.

## Success criteria

Keep going until all six are true.

1. **Accountable's end-to-end tests in `e2e/` pass against the built desktop app,** and every behavior they check is still checked.
   - A test can change how it starts the app, sets up data or simulates a failure. Tests of what the desktop app no longer has, such as sign-in, the teammates, the servers, Supabase and Render, are removed or replaced.
   - The speed tests can allow more time when `CLAUDE_CODE_REMOTE` is `true`, and keep their limits elsewhere.
   - The backend's unit tests move to the new backend, keeping their names and the 80% coverage rule.
   - No test is skipped, and `docs/TEST_CHANGES.md` lists every test removed or changed, with the reason.
2. **The backend gives the same answers.** Before it changes, record the Python backend's answer to every JSON read in the API for every sample record, with the date and time zone fixed from outside its code. A test compares the new backend's answers with these recordings, apart from who added or changed each record, and the recordings don't change after that. Quote and invoice PDFs have the same text as the snapshots in `backend/tests/characterization/`, apart from line and page breaks.
3. **It works offline.** The app makes no request outside itself, and the end-to-end tests fail if it tries. The installed app has no network port open.
4. **It installs and runs.** On Linux, `npm run make` builds an installer that installs the app, which opens with the sample data. The same command builds the Mac and Windows installers on those systems. I'll build and open it on my own computer from a fresh clone, and it must work first time.
5. **`npm run check` passes,** and the spec in `docs/` describes the desktop app as built.
6. **An independent evaluation passes.** A thread that built nothing and changes no code checks each criterion from a fresh clone. That includes checking the changes to `e2e/` against `docs/TEST_CHANGES.md`, and checking that no agent has changed `INTENT.md`. It goes through every screen in the spec in the built app, taking screenshots, and writes the results and evidence in `docs/EVALUATION.md`. If anything fails, fix it and evaluate again, up to three times.

## How to carry this out

Each thread works on its own branch from `main`, and merges its finished work into `main` through a pull request. I won't review anything until the work is finished. When the evaluation passes, tell me. If the third evaluation fails, stop and tell me what's left.
