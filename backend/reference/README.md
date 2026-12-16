# Reference answers of the old Python backend

Accountable Desktop's backend is TypeScript, in `desktop/backend/`. The Python backend it replaced is gone from this
repo. What stays of it is the evidence that the new backend gives the same answers:

- `recordings/` holds the Python backend's answer to every JSON read in its API, for every sample record, with the
  date fixed at 2026-10-31 15:00 and the time zone at UTC from outside the backend's code. Each file holds the
  request, the status and the body. `desktop/backend/parity.test.ts` compares the TypeScript backend's answers with
  them, apart from who added or changed each record (the desktop app has one user).
- `../tests/characterization/` holds the text of the Python backend's quote and invoice PDFs.
  `desktop/backend/pdf.test.ts` compares the new PDFs' text with it, apart from line and page breaks.

**Do not change or regenerate any of these files.** The Python backend that recorded them was removed on purpose, so
they can't be recorded again. They were taken from it before it changed.

Not recorded: the sign-in routes and `/api/me` (the desktop app has no sign-in), the logo image, and the PDFs, which
are checked against the text above. Write routes are not reads, so not recorded.
