# Reference answers of the Python backend

`recordings/` holds the Python backend's answer to every JSON read in its API, for every sample record,
with the date fixed at 2026-10-31 15:00 and the time zone at UTC from outside the backend's code
(`record.py` sets `TZ` and the clock). Each file holds the request, the status and the body.

These are the reference a TypeScript backend is compared with, apart from who added or changed each record
(the desktop app has one user). **Do not regenerate them** once the Python backend is gone or changed:
`backend/tests/test_reference_recordings.py` fails if they no longer match what this backend answers.

Not recorded: the sign-in routes and `/api/me` (the desktop app has no sign-in), the logo image, and the
PDFs, which are checked against `backend/tests/characterization/`. Write routes are not reads, so not recorded.

To record again, only while the Python backend is unchanged: `npm run record:backend`.
