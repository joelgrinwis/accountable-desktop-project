# Spec: Security

Part of the [spec](../spec.md), which has the summary, the terms, the quality rules and the index of every area file.

## Security

Accountable Desktop has one user on one computer, no accounts and no server, so most of what the web app guarded isn't there to guard. What matters is that nothing outside the app can reach its data, that the app reaches nothing outside itself, and that what's typed can't run as code. Each point has an id, S1 and so on, which other files refer to.

### The app's own address

- **S1.** The window's pages and its API are both at `app://accountable/`, which the app's main process answers itself. No server is started and no network port is open, so nothing on this computer or another can send the app a request. The end-to-end tests check that the app has no network port open, and that the debugging port its own launcher opens is the only one.
- **S2.** The API answers only the window's own requests. It needs no token or cookie, because nothing else can reach it, and the window keeps none: the page stores no token, and no request carries a cookie or an `Authorization` header. A request body that names who made a change has it ignored, as any unknown field is (U7).
- **S3.** The app makes no request outside itself. The window refuses every request whose address isn't the app's own, `devtools:`, `data:` or `blob:`, whatever starts it, a script, an image or a font, and Chromium's own background services (its component updater, sync, pings and background networking) are switched off. The spell checker is off too, because it would fetch its dictionary. The end-to-end tests fail if a request to a web address is attempted, and check that a read, a write and a file from another address all fail.
- **S4.** A link to a web address or an email address opens in the system's browser or mail app, never in the app's window, and so does a window the page tries to open. Only `http`, `https` and `mailto` links are passed on, so a saved value can't start another program. The app's window never navigates away from its own address.
- **S5.** The window is sandboxed, with context isolation on, Node integration off and no preload script, so nothing in a page can reach the computer's files or programs, as Electron's security recommendations ask. The built app serves only the files in `frontend/dist`, so no address in the window can reach the code, the data file or anything else on the computer, however the address is written, and the app's own files are still served.
- **S6.** A window with changes not yet saved asks "Leave this page?" before a reload or a close, which Electron would otherwise refuse without a word.

### The data file

- **S7.** The data is one SQLite file in the system's folder for app data, owned by whoever runs the app, and no route sends the file or any part of it, apart from the records the API gives. It is never in this repo: `.gitignore` keeps `data/` and `*.db` out of git, and the tests use files of their own and refuse a path in `data/`.
- **S8.** Nothing the app needs is secret. It has no passwords, keys, tokens or settings that hold one, so there's nothing to put in `.env`, and gitleaks runs over the repo and its history as part of `npm run check` to keep it so.
- **S9.** The company settings ([B1](settings.md#company-settings)) are the user's data, not keys or configuration. They hold no secrets and live in the data file with the records.

### Requests

- The API accepts only JSON request bodies. The logo travels inside one, as base64 (B21), so no route reads a file upload.
- Website links must be `http` or `https`, so a saved value can't run a script when clicked.
- A quote's PDF draws everything typed as plain text, never as markup or formatting (Q32), so a description or a name can't change what the PDF shows or does. The PDF is made by the backend from the saved quote.
- The backend works out every amount on a quote from its lines and the tax rate, and never takes a subtotal, tax or total from the request (Q15).

### Invoices and the logo

- The backend works out every amount on an invoice and every balance itself, and ignores any figure a request sends (V9). A payment is checked against what's owed inside the save's own transaction, so no pair of requests can overpay an invoice (V16).
- An issued invoice can't be changed through any route (V12), so what a customer was sent stays as it was.
- Anything typed into an invoice or the company settings goes onto the PDF as plain text, never as markup (V25), and the preview draws it as SVG text, never as HTML.
- The logo is kept only if its own header reads as a PNG or a JPEG, whatever its name or stated type, and no larger than 1 MB or 2,000 pixels on a side, so a small file can't unpack into a huge image (B21). SVG is refused, because it can carry a script. The logo is sent back with the type the check found and `X-Content-Type-Options: nosniff`, so a browser never treats it as anything else.
