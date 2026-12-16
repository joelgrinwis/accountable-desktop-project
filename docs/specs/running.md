# Spec: Running, sample data and keeping data

Part of the [spec](../spec.md), which has the summary, the terms, the quality rules and the index of every area file.

## How it runs

Accountable Desktop is one app on one computer, on Mac, Windows or Linux. It needs no server, no account and no internet connection, and its data is one SQLite file in the system's usual folder for app data.

| | |
|---|---|
| Started by | Opening the installed app, or `npm run dev` while building it |
| Address | None. The window opens its own pages at `app://accountable/`, and nothing listens on a network port |
| Data | `accountable.db`, in the app data folder: `~/Library/Application Support/Accountable` on a Mac, `%APPDATA%\Accountable` on Windows, `~/.config/Accountable` on Linux |
| The user | Joel Grinwis, always, with no sign-in (U1) |
| Internet | Never needed, never used |
| Sample data | The first time the app starts, and from File > Start again from sample data |

- **C8.** Nothing outside the app decides how it runs. There are no settings to give it, no `.env` and no environment variables, so it can't be pointed at anything but its own data file. The end-to-end tests start it with Chromium's `--user-data-dir` set to a new folder, which is the one way to run it on another data folder, and the unit tests open the backend on a file or in memory of their own.
- **C9.** The app makes no request outside itself: the window's every request that isn't to `app://accountable/` is refused, and Chromium's own background services, such as its component updater and its spell checker's dictionary download, are switched off ([S3](security.md#security)).
- **C10.** It installs with the usual installer for each system, with nothing else to install first: a `.dmg` on a Mac, a Squirrel `AccountableSetup.exe` on Windows, and a `.deb`, with a `.zip` too, on Linux. `npm run make` builds the one for the system it runs on. The installers aren't signed, so each system warns on the first opening, and `README.md` says how to open the app anyway. A `.deb` needs the two packages every desktop Linux has, and `sudo apt install ./file.deb` fetches them if one is missing.

## Sample data

- **M1.** A new database is filled with sample data, the sample company's settings included ([B12](settings.md#starting-values)). "New" means the database was only just created, not that its tables are empty, so an emptied database stays empty after a restart. That's a new `accountable.db`, which the app makes the first time it starts. The data file is made with every table, so there is nothing to carry forward from an older version, and every section has its sample records from the first start, the books' entries ([J9](books.md#the-records-that-already-exist)) included.
- **M2.** Sample dates are worked out from the day the data was made, so a fresh file always looks current. Start again from sample data, in the File menu, refreshes them.
- **M3.** The content is fictional, realistic and the same each time, in these rough amounts:

| Record | About | Must include |
|---|---|---|
| Organizations | 30 | At least 6 industries |
| | | 6 suppliers added for the bills, such as a software vendor, a contractor and an office landlord, with no deals, and at least one customer that also sends bills, so it's both |
| Contacts | 75 | Every status, with the main contact of every won deal a Customer |
| Deals | 80 | 36 open across all four open stages, at least 5 of them late, and some closing in each of the next 3 months |
| | | 32 won and 12 lost across the past 12 months, with a win in every month and an upward trend |
| | | At least 2 wins dated this month, even on the 1st |
| Activities | 300 | All three types, at least 6 overdue follow-ups and at least 10 upcoming |
| Products | 12 | Licenses, support plans, training days and services at prices that fit the sample deals, at least 3 of them with cents, such as $49.50, and 2 archived |
| Quotes | 40 | Built from the sample products, at least 3 lines on most, with prices from the price list and some changed by hand. Drafts and sent quotes on the deals in Proposal and Negotiation, every one of those deals with at least one, including at least 2 expired and 1 declined, where the declined one has a newer quote on its deal, as a copy would |
| | | One accepted quote on every deal won in this month or the two before, with the lines the deal was sold with, which its invoice has too, so its value is the deal's to the cent, sent before the deal's close date and accepted on it |
| | | Organizations with quotes on more than one of their deals, so their panels look full |
| | | Each accepted quote has its sample invoice linked to it (V36): the first invoice on its deal, whose lines are the quote's, draft, issued or void. A later invoice on the same deal, such as the one made again after a void, isn't linked. So every accepted quote has exactly one invoice, and shows Open invoice |
| Invoices | 33 | One for each won deal of the last 12 months, with the lines the deal was sold with, the same as its accepted quote's where it has one, so its subtotal is the deal's value, plus a void one on a deal that was then invoiced again. Most paid. 2 to 4 part paid and not yet due, at least 2 issued and not yet due with nothing paid, two overdue in each group from 1 to 30 days to over 90, for two different organizations (V29, X19), some of them part paid, and a customer with both a not-yet-due and a late invoice and another with invoices in several late groups, so the bars of Aged balances show several colors, and drafts on this month's wins of the last few days, 2 or 3. Each with 2 to 4 lines from the sample products |
| Payments | 35 | At least one in each of the last 12 months, including this month even on the 1st, when an older invoice is paid late, by bank transfer, card and check, about half with a reference |
| Bills | 85 | Bills dated in each of the last 12 months, from the suppliers, in every category, with the Money section's spending chart full in every month. Unpaid ones are due in the next 30 days, and two for different suppliers are in each of Aged balances' five parts (X19): not yet due, and 1 to 30, 31 to 60, 61 to 90 and over 90 days past due, with a supplier that has bills in several parts. None is paid before the cash flow's first day, so the sample data moves no cash before the opening balance's date (J13) |
| | | Regular monthly bills, such as a software subscription, a contractor's invoice and the office rent, and at least 4 occasional large ones over $5,000 each |
| | | Most paid, each on a date between its bill date and today. At least 6 unpaid and due in the next 30 days, spread across them, and at least 9 overdue, with unpaid bills from two different suppliers in each part of Aged balances (X19) |
| | | Some with tax and some without, at least 2 dated this month, even on the 1st, and no supplier with two of one number |
| Journal entries | About 230 | One for each issued invoice, payment, bill, paid bill and the opening balance, a reversing pair for the void invoice, and none for drafts, all put down to the one user, so the books balance, Receivable matches the invoices and Payable the unpaid bills, and the Cash account today equals the cash flow's Cash today ([J13](books.md#reading-the-books)). No sample payment or paid bill is dated before the opening balance's date. At each of the balance sheet's 12 stops, the last day of each of the last 11 months and today, Cash, Receivable, Payable, Tax payable, Owner's equity and Profit to date are all above zero ([X18](balance-sheet.md#reading-it)) |
| Company settings | One set | The made-up company in B12, with the Banner design, its accent color and its logo, and an opening balance as of the first day of the cash flow's first month, so the cash flow shows a full year of history and three months of forecast from the first visit, with the balance above zero in every month |

- **M4.** Every sample deal has a full stage history, so timelines and the funnel look right from the start. A won deal with an accepted quote was moved to Won by the user, on the day it was accepted. Its invoice was added later that day, as every sample invoice was added after its deal was won. So the dashboard's figures agree with each other: each month's revenue and deals won are what those wins were invoiced for, and in the last three months what their quotes accepted, and what the Money section shows customers owe and have paid adds up to what was issued.
- **M5.** Emails and websites use the reserved `.example` domain, so nothing points at a real company.
- **M6.** The sample Won and Lost columns start newest first.
- **M7.** The sample data puts every sample record and stage change down to the one user (U14), every sample invoice's issuing and payment too, and the company settings as last changed by the user, on the day the data was made (B12).
- **M8.** The sample quotes take their numbers in the order they were made, from QT-0001, through the same count as any quote (B15), so the next new quote carries on after the last one. Each sent quote's company details, tax and Prepared for are the sample company's and its deal's as they were when it was sent.

## Running and keeping data

- **C1.** The app is the same on Mac, Windows and Linux. `npm run make` builds its installer on the system it runs on, and `npm run dev` builds the app and opens it without one, fetching what is missing on the first run. Node 24 or later is the one thing to have, to build it. The Linux installer is built and tried in the cloud, and the Mac and Windows ones are built and tried on those systems.
- **C2.** The app starts and works with no internet connection, always. It loads nothing from outside the computer, including fonts.
- **C3.** Every change survives closing the app and opening it again. A change is saved in the data file as soon as the app answers it.
- **C4.** The File menu has two entries that change all the data, each after a warning, in a dialog, that says everything will be replaced or removed and can't be undone, and each does nothing unless the user chooses its button. **Start again from sample data** replaces everything with fresh sample data, invoices and payments included, and puts back the sample company's settings, its logo and opening balance. **Start empty** removes every record, products, quotes, invoices, payments and bills included, and leaves the company settings and the logo as they are (B12), the opening balance included, so an emptied app's cash flow shows the balance as a flat line. Both reset the books with the records: Start again from sample data posts the entries for the sample records and the sample opening balance, and Start empty removes every journal entry and then posts the opening balance's again from the settings it leaves, so the books still agree with them (J10). Both start the counts that number quotes and invoices again at 1 (B15), and both keep the one user. When one has run, the window reloads, so every screen shows the new data.
- **C5.** After Start empty, every screen still works and invites the first record, and the Company settings page shows the settings as they were.
- **C6.** Both are safe to run while the app is open on any screen. A cancelled warning changes nothing.
- **C7.** There are no backups and no export. The data is the one file `accountable.db`, in the folder in "How it runs", so uninstalling the app doesn't remove it, but deleting that folder, or losing the computer, loses everything. Copying the file while the app is closed is the backup, and `docs/STATUS.md` says where it is for each system. A new file replaces nothing: if the file exists, the app opens it.
- **C11.** Not in this version: moving data in from the web app, syncing between computers, and updating the app itself. A new version is a new installer, and it opens the same data file.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Sets up if needed, builds the app and opens it, without an installer |
| `npm run make` | Builds the installer for the system it runs on, in `out/make/` |
| `npm test` | Sets up if needed, runs the type checks and all tests, and fails if any fail or a unit suite's coverage is under 80% |
| `npm run check` | Runs the code checks in [Testing](testing.md#testing), then everything `npm test` runs, and fails if any of them fail |
| `npm run check:quick` | The same, without the end-to-end and speed tests |
| `npm run e2e -- <files>` | Only the end-to-end tests chosen with Playwright's own arguments, such as files or `-g`, each on a data folder of its own |
| `npm run format` | Fixes the formatting with Prettier |

`npm run dev` can't depend on any npm package, because on the first run none are installed. So `scripts/dev.mjs` starts with what comes with Node:

1. Check that Node is version 24 or later. If not, say so and how to get it, then stop.
2. Run `npm install` if `node_modules` is missing, or if `package-lock.json` is more than 2 seconds newer than `node_modules/.package-lock.json`. Compare that file and not the folder, because the folder's date doesn't reliably change and a needless install would break offline starts. npm writes the two files less than a millisecond apart, hence the margin. If an install fails with `node_modules` already there, warn and carry on.
3. Build the frontend, compile `desktop/`, copy the files the backend reads when it runs, and open the app with Electron. Closing the window ends it, apart from on a Mac, where the app stays in the dock until it's quit. Ctrl+C in the terminal ends it too.

Scripts run through Node, with no shell-specific syntax, so they behave the same on all three platforms. Windows can't run `npm.cmd` directly with Node's `spawn`, so every process starts through one helper in `scripts/setup.mjs`.

The data file is `accountable.db` in the app data folder. `npm test` and `npm run e2e` pick a data file path for each run in a temporary folder, and the tests refuse any path inside this repo's `data/` folder, so no test can touch real data.

`docs/STATUS.md` is where the run instructions live, written for someone non-technical: building and installing the app, opening it the first time without a signature, what is on each screen, the File menu's two entries and where the data file is.
