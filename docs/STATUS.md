Accountable Desktop is the desktop app, built from the web app Accountable. `docs/spec.md` describes it as it stands, and `INTENT.md` says what changed from the web app. The history of the web app is in its own repo.

## Running Accountable

Accountable Desktop is an Electron app for one person. It has no sign-in, no server to start and no internet connection to make. Its data is one file on your computer. Python and uv aren't needed.

### Install, once

Install **Node**, version 24 or later, from <https://nodejs.org>, then in this folder run `npm install`.

### Try it, or build the app

- `npm run dev` builds the app and opens it in its own window. The first time it fetches what is missing, so it takes a few minutes and needs the internet. After that it starts in seconds. Close the window to stop it, or press Ctrl+C in the terminal.
- `npm run make` builds the installer for the system it runs on, so build on the system you want to install on. The result is in `out/make/`: a `.dmg` on a Mac, `AccountableSetup.exe` on Windows, and a `.deb` and a zip on Linux. The installers aren't signed, so each system warns you the first time. `README.md` has the steps to open the app anyway on each system.

The app opens straight on the dashboard, as Joel Grinwis, with made-up sample data to look around in.

### Your data

Everything is in one file, `accountable.db`, in the app's data folder: `~/Library/Application Support/Accountable` on a Mac, `%APPDATA%\Accountable` on Windows, `~/.config/Accountable` on Linux. The installers and uninstalling leave it alone.

- **File, then Start again from sample data…** replaces everything with fresh sample data, invoices and payments included, and puts back the made-up company's settings, logo and opening balance.
- **File, then Start empty…** removes every record, invoices and payments included, so you can type in your own. It leaves the company settings and the logo as they are.

Both warn you first and only go ahead when you confirm.

To back up, copy `accountable.db` somewhere safe. There's no undo and nothing is backed up for you, so if the file is lost, your records go with it.

### What's in it

Products is the price list: what the business sells, each with a unit price in dollars and cents. Archive takes a product off the list without deleting it. Tick Show archived to see archived products, and Restore puts one back.

Quotes are the prices offered on a deal: New quote on an open deal's page, or in the Quotes section, opens a draft with a preview beside it of what the customer will get. Add products from the price list, change their quantities, descriptions and prices, and Save quote. Mark as sent when it's ready, then Accept when the customer says yes, which moves the deal to Won at the quote's value, or Decline. Download PDF saves the quote as a PDF to send. A sent quote can't be changed, so Copy to new draft starts a new version. Quotes are never deleted.

Invoices bills customers for won deals. New invoice on a won deal's page starts a draft: add lines from the price list, change a quantity, a price or a description, and the preview beside the form shows the invoice as the customer will see it. Save draft keeps it. Issue invoice gives it its number and due date, and after that it can't be changed, only voided. Record payment notes money as it arrives, and Download PDF saves the invoice to send. The Invoices section lists every invoice, with a filter for drafts, overdue ones, paid ones and the rest, and each deal's and organization's page shows its invoices.

Bills holds the bills the business receives from its suppliers. A supplier is any organization, so add a new one in Organizations first. Each bill has the supplier's bill number, a bill date, a due date 30 days later unless you change it, the amount and the tax as they appear on the bill, and a category. Bills opens on the unpaid ones, earliest due first, so overdue bills come first: a bill is overdue once its due date has passed. Mark paid asks the date you paid it, and Mark unpaid undoes it, with Undo on its message for 10 seconds. An organization's page lists its bills, and an organization with bills can't be deleted.

Below the dashboard's own part, the Money section starts with the cash flow: the money in and out in each of the last 12 months, the cash balance at each month's end, and a dashed forecast for the next 3 months from the open invoices and unpaid bills. The Likely deals switch adds the open deals as a band on top of the forecast, and clicking this month or a forecast month lists what's expected in it. The balance counts from the opening balance in Company settings, and without one the chart shows money in and out with no balance. Below the cash flow, the Money section puts what customers owe us beside what we owe suppliers. On the left: what customers owe, how much is overdue and how late, and the payments received each month. On the right: what we owe and what's overdue, a timeline of the bills due in the next 30 days, and spending by category for the last 12 months.

The menu under your initials also has an Accounting group, with Profit and loss, Balance sheet, Journal and Aged balances. Behind them the books are kept: every invoice, payment, bill and opening balance posts its entries, and the sample data posts its own.

The search box in the top bar finds organizations, contacts, deals and active products by any part of their name. The round button at the top right, with your initials, opens a menu with your name, the theme, the Accounting pages and Company settings. Company settings holds the business's details for its quotes and invoices: its name, address, email and phone, the sales tax, the payment terms, and the prefixes for quote and invoice numbers. Its Cash panel holds the opening balance, the cash in the bank at the start of a chosen day, which the dashboard's cash flow counts from. Its Documents panel sets how invoices look: one of three designs, an accent color and the company's logo, with a sample invoice that changes as you choose. The theme can be Light, Dark, or System, which follows your computer's own setting as it changes. The window remembers your choice.

### Stop it

Close the window. `npm run dev` also stops with Ctrl+C.

## Running the tests

`npm run check` runs the code checks and then `npm test`. `npm test` runs the type checks and every test: the desktop backend's, the frontend's and the end-to-end tests of the built app. It takes about four minutes on a 10-core Mac, and ends with a short summary. It keeps going if one part fails, names what failed at the end, and exits with an error. A leftover `.only` in a test also counts as a failure, because it would quietly skip other tests. It uses its own temporary data files and the built app, so it never touches your data. In the cloud it runs under `xvfb-run`, since the app needs a display.

The end-to-end tests run side by side, using a number of workers chosen from your computer's cores and memory, so a smaller computer runs fewer at once and takes longer. To set the number yourself, for example while the computer is busy, run `ACCOUNTABLE_TEST_WORKERS=2 npm test`. The speed tests always run last and alone, so their timings are fair.

You can run the tests in several worktrees at once, with nothing to set. Each run uses ports no other run is using. No more than two go at once: the rest wait for a turn, in the order they started waiting, printing a line that says so and how many runs are ahead. The two going share the workers, and each run's speed tests wait until the others have finished their checks and end-to-end tests. So runs together take longer than one alone, but each gets a fair result.

To run some of the end-to-end tests on their own, such as one file, use `npm run e2e -- e2e/settings.spec.ts`. Playwright's own options work after the file, such as `-g "a save"` to pick tests by name.

Each run leaves a report of the end-to-end tests, with a screenshot of each failure. `npx playwright show-report playwright-report/main` opens it, and `playwright-report/speed` has the speed tests'. Run `npm run check` before merging.

