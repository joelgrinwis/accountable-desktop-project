This project will use the following high level technical stack:

1. Electron, so Accountable installs and runs as a desktop app on Mac, Windows and Linux
2. TypeScript throughout, on Node.js 26, the current LTS (24 or later works). The React and Vite frontend in `frontend/` carries over, and the backend moves from Python into the app itself. Python and uv aren't needed to build, run or test it

The frontend gets its data from the backend's JSON API, answered inside the app with no network port open. The backend keeps its data in a SQLite file in the usual folder for app data on each system, and fills a new database with the sample data the first time the app starts.

Prefer popular, well-supported libraries to custom code, such as for the database, the PDFs, the tests and the installers. Choose a SQLite library with prebuilt binaries for Electron on Mac, Windows and Linux, so nothing needs compiling. Don't hand-roll what a mature library does well. Follow Electron's security recommendations.

Commands are npm scripts in a `package.json` at the repo root, so they work the same on Mac, Linux and Windows:

- `npm run dev` fetches whatever is missing on the first run, then opens the desktop app in development
- `npm test` runs all the tests and fails if any test fails
- `npm run check` runs the formatting, lint, complexity, type and secrets checks and all the tests, and fails if any of them fail. `npm run check:quick` leaves out the end-to-end tests
- `npm run format` fixes the formatting
- `npm run make` builds the installer for the system it runs on
- A git pre-commit hook, through lefthook, formats the staged files, then runs the lint, type and secrets checks

npm 11 runs a dependency's install script only when `allowScripts` in `package.json` lists it, so list each one the app and the installers need on every system, such as Electron's, and `macos-alias` and `fs-xattr` for the Mac `.dmg`. The cloud runs Linux, so check the lockfile for packages that only Mac or Windows installs.

`docs/STATUS.md` and the "Running the app" section of `README.md` say how to run the app.

Testing will cover:

1. Unit tests, using Vitest
2. End-to-end tests of the desktop app, in `e2e/`, using Playwright Test and its support for Electron

The tests use databases of their own and never touch the user's data. In the cloud there's no display and the tests run as root, so they run under `xvfb-run`, and only the tests' launcher passes `--no-sandbox`. The app itself keeps Chromium's sandbox.
