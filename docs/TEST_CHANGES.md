# Test changes

Every backend test that was removed or changed on the way to the TypeScript backend, with the reason. Tests that moved unchanged apart from the language are not listed. Each area adds its own section.

## Products, company settings, quotes, invoices and payments

Python files moved to `desktop/backend/products/products.test.ts`, `quotes/quotes.test.ts`, `invoices/invoices.test.ts`, `invoices/payments.test.ts`, `invoices/money.test.ts`, `company/settings.test.ts`, `company/logo.test.ts` and `company/documents.test.ts` (tax and numbers). Test names keep the Python function names.

### Changed

- Tests that signed in as another teammate (`sign_in_as`, `shared_api`, `SUPABASE_PERSON`): there is one user now, so they check that the one user is recorded, or are removed where they only compared two users.
- Tests that sent a number such as `4950.0` or the raw JSON text `8.8750000000000001` (`test_a_number_is_checked_from_every_digit_sent`, `test_a_number_written_any_way_json_allows_is_read_exactly`, `test_the_words_python_reads_as_numbers_are_refused`, `test_a_fraction_of_a_cent_written_out_in_full_is_refused`, and the `1.5`/`2.0`/`30.0` cases): JavaScript reads `4950.0` as the integer 4950 and loses digits beyond a double before the backend sees them, so these can no longer be told apart. The cases a JavaScript number can still show are kept.
- Tests that ran two requests at the same time (`test_two_payments_at_once_…`, the concurrent number test): the desktop backend runs one request at a time, so they became `…_in_a_row_…` tests that send them one after the other.
- Tests that changed organizations and deals through CRM write routes now change the rows in SQL where the route is another area's, or use the same route.
- `crm/writes.test.ts` (CRM thread): `deletes one, taking its contacts' link away…` deletes organization 2 instead of 1, because the sample invoices now hold organization 1.
- `search.test.ts`: `is not part of the app until the products area brings its kind` became `is part of the app, with the products' kind after the CRM's`, as products now registers the search.
- A DELETE on a path with no route answers 404 where Python answered 405.
- `parity.test.ts`: the cash-flow entry left WAITING_FOR_OTHER_AREAS, as the CRM's likely deals are in.

### Removed

- The Postgres index-length test and the test that a database index is created after a skipped check: they are about the Postgres/SQLAlchemy layer, which is gone.
- `test_the_shared_app_saves_them_for_whoever_signed_in`, `test_every_teammate_sees_the_same_settings`, `test_who_saved_comes_from_the_token_never_the_body` (replaced by `…_from_the_app_never_the_body`): no sign-in.
- `test_a_second_row_cant_be_added` keeps its name and now checks SQLite's constraint directly.
- `test_the_longest_name_fits_the_postgres_index_whatever_its_characters`: it checks a Postgres index's length limit, which SQLite has no such thing as.

### Ported later, with the same names

These Python files had only been covered by the recordings. They are now Vitest tests with the Python function names, run through the routes as before.

- `test_invoice_figures` -> `invoices/figures.test.ts`; `test_quote_invoice` -> `invoices/quote-invoice.test.ts`; `test_quote_invoice_figures` -> `invoices/figures-cases.test.ts`; `test_quote_invoice_numbers` -> `invoices/quote-invoice-numbers.test.ts`.
- `test_quote_pdf` and the quote half of `test_quote_invoice_pdfs` -> `quotes/pdf.test.ts`; `test_invoice_pdf` and the invoice half -> `invoices/pdf.test.ts`. The PDF's text is read with `unpdf` where Python used `pypdf`, so a page's line breaks are folded into spaces (a character the fonts lack is checked as `Acme Ltd end`, with its blank folded away) (the recordings are compared the same way), and an image is counted from the page's drawing operations where Python counted its XObjects.
- `test_document_layout` -> `company/document-layout.test.ts`; `test_document_fonts` -> `company/document-fonts.test.ts` (the fonts' widths are read back with `fontkit` where Python read them with ReportLab).
- The sample-data tests of these areas: `products/sample.test.ts`, `quotes/sample.test.ts`, `invoices/sample.test.ts` and `company/sample.test.ts`, each for the same six seeding days. The sample data of the CRM, the bills and the books is in those areas' own sections.
- `test_each_accepted_rate_sent_as_a_number_is_kept_the_same`, the opening-balance, one-field and logo "who changed" tests, `test_the_logos_route_sends_its_bytes_with_the_type_found_and_nosniff`, `test_the_design_and_color_are_in_the_settings_documents_read` and `test_with_no_logo_documents_read_none` -> `company/settings-changes.test.ts`.
- `test_the_database_refuses_an_add_that_gets_past_the_check` and `…_a_rename_…` -> `products/products-database.test.ts`, against SQLite's unique index.
- `test_a_failure_partway_through_issuing_gives_its_number_back` (a trigger on the books' table makes issuing fail partway, where Python replaced a function) and `test_a_draft_saved_after_a_teammate_issued_it_gets_the_409` -> `invoices/issuing.test.ts`.
- `test_the_timeline_shows_who_accepted` and `test_who_added_and_last_changed_a_quote_through_every_change` -> `quotes/quotes-who.test.ts`.

### Changed in these ports

- Where a test signed in as another teammate (`sign_in_as`, `DANA`, `ALEX`), it now checks that the one user is named, and that a repeated save keeps the first moment: `test_a_draft_saved_after_a_teammate_issued_it_gets_the_409`, `test_entering_an_opening_balance_records_who_did_and_saving_it_again_changes_nothing`, `test_saving_or_removing_the_logo_sets_who_last_changed_the_settings`, `test_who_added_and_last_changed_a_quote_through_every_change`, `test_the_timeline_shows_who_accepted`, `test_archived_products_were_last_changed_by_another_teammate` (the product's change is later, by the same user), `test_every_invoice_and_payment_is_put_down_to_a_teammate`.
- `test_a_new_database_gets_the_sample_company_from_dana_whitfield_on_the_seeding_day`: the sample company is saved by the one user.
- `test_who_recorded_each_payment_comes_from_the_token` is `…_comes_from_the_app`, as the settings one is.
- Tests that ran two requests at the same time, now one after the other: `test_two_requests_at_once_make_one_invoice_and_one_refusal` is `…_two_requests_in_a_row_…`, and `test_numbers_taken_at_the_same_moment_have_no_gaps_or_repeats` is `test_numbers_taken_in_a_row_have_no_gaps_or_repeats`. `test_two_accepts_at_once_give_one_accepted_quote`, `test_twenty_drafts_issued_at_once_get_twenty_numbers_in_a_row` and `test_two_payments_at_once_that_would_overpay_together_cant_both_go_in` were already `…_in_a_row_…`.
- `test_both_aged_balances_views_have_two_organizations_in_every_part_and_several_in_more_than_one` and `test_the_dashboard_agrees_with_the_invoices_and_the_accepted_quotes` read the aged balances, the dashboard and the invoices' money through the app's routes, where Python called the functions behind them.
- `test_the_sample_cash_balance_covers_the_year_and_the_forecast_and_stays_above_zero` reads `/api/cash-flow`.
- `test_the_numbers_follow_the_order_the_quotes_were_made_and_the_next_carries_on` takes the next number with the same function the routes use, where Python took it with `take_number`.
- `test_the_fonts_are_carried_in_the_file_cut_down_and_its_title_is_the_number`: the subset's tag and `FontFile2` are read from the file's text, where Python followed the font dictionaries.
- `test_a_drafts_pdf_waits_for_a_company_name` found that a quote's PDF was made without a company name; it now answers 409 as the Python backend did. The logo's route now sends `x-content-type-options: nosniff`, and the three SIL Open Font Licence texts are back in `desktop/backend/fonts/`, which the Python backend carried and the move had left out.

### Left to the other threads

`test_sample_data` tests of the CRM, the bills and the books (including the "four made up teammates" tests, which are gone with the teammates), `test_timeline` and `test_settings` (the Supabase settings) are in the CRM section.

## End-to-end tests (`e2e/`)

The tests now run against the built desktop app, driven with Playwright's Electron support. `npm run build` is not needed first: `npm test` and `npm run e2e` build the app, and on Linux with no display they run under `xvfb-run`. Each test starts its own copy of the app on a new data folder, which begins with the sample data, so no test depends on another and none touches real data. The files `e2e/app-main.mjs`, `app.ts`, `api.ts`, `desktop.ts`, `fixtures.ts`, `helpers.ts` and `limits.ts` are the new set-up.

### How a test starts the app, sets up data or simulates a failure (every test)

- `page` is the app's window. `page.goto("/x")` still takes paths, and `request` still has `get`, `post`, `patch`, `put` and `delete`, but it is answered by the app itself, since nothing listens on a port.
- `page.route` and `page.unroute` still work on the app's own API (Playwright can't see requests to the app's own address), through `e2e/app-main.mjs`, which asks the test about each request while a route is set. `route.fulfill`, `continue`, `abort` and `fetch` behave as before.
- `resetToSampleData()` and `emptyDatabase()` change the app's data file through a second connection, as the Python command did. `test.beforeAll(resetToSampleData)` and `test.beforeEach(resetToSampleData)` are removed, because every test already starts on the sample data. `test.beforeAll(emptyDatabase)` became `beforeEach`, because each test has its own copy.
- `test.describe.configure({ mode: "serial" })` is removed from `accounting`, `aged-balances` and `journal`: the tests shared one database before, and now each has its own.
- Files the app saves (PDFs) go to a folder of the test's, and `saveFile` waits for them. Playwright's `download` event is not sent by Electron, and the system's Save dialog can't be answered in a test.
- The "Left the computer" check now fails on any request to a web address (`http`, `https`, `ws`, `ftp`, `file`), with no local addresses allowed, since the app has no server of its own. The app also starts with Chromium's component updater and background networking switched off.
- The page's cache is off in tests, so a route a test sets sees every request, and a question about leaving a page with unsaved changes is answered "Leave", as Playwright does on a web page. The app now asks that question itself (new test in `data`: "a page with changes not saved asks before it is left, and Stay keeps it"), with its own dialog, where Electron would have refused to leave without a word.
- A route that aborts a request now fails it with `ERR_UNEXPECTED` in the console, where a closed port gave `ERR_CONNECTION_REFUSED`, so the tests that expected a console error for it name both.
- The app's own requests, not just the page's, are logged and any to a web address fail the test (this found the spell checker fetching its dictionary from Google, now switched off).
- `expect(page).toHaveURL("/path")` with a string became a regular expression or the full `app://accountable/…` address, because Playwright has no base address for the app.
- Tests with a made-up teammate, such as Alex Rivera as the signed-in person and Dana Whitfield as another, now use the one user, Joel Grinwis (`SIGNED_IN`). Names kept: `activities` "each logged activity shows who logged it", "a deal moved on the board shows who moved it on the deal's timeline", `bills` "a bill's page says who added it and who marked it paid", `products` "a product's page says who added it and who archived it". They now check that the one user is named as having added and as having changed the record.

### Changed

- `records` "a new organization shows who added it, and who last changed it once another teammate edits it" is now "…once it is edited".
- `menu` "the menu shows the initials, the name and email, the themes, Company settings and Sign out" is now "…the themes and Company settings, and no Sign out".
- `menu` "`<theme>` on a dark device survives a reload, a new tab and signing out" is now "…survives a reload and a restart of the app": the app has no tabs, and no sign-out.
- `menu` "System follows the device while the page is open, on the sign-in screen too": the sign-in screen part is gone.
- `menu` "`<theme>` saved on a `<device>` device is in place before the app's script runs" holds back the built script `assets/index-*.js` where it held back `src/main.tsx`.
- `menu` "text on every screen meets the contrast rules": the last screen, the sign-in screen, is gone.
- `accounting` "the menu has Accounting with its four links…": no Sign out at the end of the menu.
- `settings` "a save is seen by every teammate" is now "a save is kept when the app is closed and opened again": the second teammate on another browser became a restart of the app.
- `pipeline` "a save held up by a busy database still lands after leaving the board": the database is in the app's own process, so a lock held from outside would stop every read as well. The save is held up on its way to the database (`holdMoves`) instead.
- `quality` "the run uses the installed Chrome" is now "the run uses the built desktop app, in Electron's Chromium".
- `quotes`, `invoices` and `stress`: the PDF's text is read with `unpdf` where the Python test used `pypdf`, and a PDF is saved through the app's own download path (see above).
- `quotes` and `stress` PDF tests need the `/api/quotes/{id}/pdf` and `/api/invoices/{id}/pdf` routes, which are added with these tests.
- `start` "a copy of the app of its own": "it prints the address, shows the sign-in screen, then lands on the dashboard…" is now "it opens on the dashboard with no sign-in, and has the sample data on every section"; "after a restart with every network route and the shared app's settings pointed at a dead port…" is now "…with every network route pointed at a dead port, the app still opens with its data and nothing loads from outside" (no shared app settings exist); "stopping the backend shows the connection message" is now "an API that doesn't answer shows the connection message", with the API's requests aborted; "Ctrl+C stops both servers" is now "closing the window ends the app, apart from on a Mac, where it stays in the dock".
- `data`: "changes survive a restart, including a card's place on the board and being signed in" is now "…and its place on the board" (there is no sign-in to keep). `npm run seed` and `npm run empty` became the menu's File > Start again from sample data… and Start empty…, with the warning dialog answered by the test: "without yes, nothing is wiped" is now "without a yes, nothing is wiped: the warning names what would go, and Cancel changes nothing"; the two "with the app running" tests keep their checks of every screen, and check the one user instead of "keeps the teammates". "an emptied database stays empty after a restart" restarts the app. The tests no longer run one after another on one shared copy.
- `stress`: the data is filled to the limits through the backend's own routes (`e2e/limits.ts`), once for each worker, and copied for each test. It is the same size as before (1,000 contacts, 500 deals, 5,000 activities, 500 products, 1,000 quotes with 5,000 lines and a 100-line draft last, 1,000 invoices with 3,000 lines and 1,500 payments, 1,000 bills, an opening balance). Two things differ: quotes are on open deals only, since a closed deal takes no quote, and invoices are all issued today, since the routes don't take an issue date. The time limits (200ms, 1s, 100ms and 300ms) are multiplied by 4 when `CLAUDE_CODE_REMOTE` is `true`, as INTENT.md allows, and keep their numbers everywhere else.

### Removed

- `sign-in`: "the Dashboard shows the sign-in screen, then opens once signed in" and the same for an unknown address and for a deal's address (replaced by "…opens straight away, with no sign-in screen" and "a deal's address opens the deal straight away"); "the screen lists the four made-up teammates", "the sign-in screen opens in the saved theme…", "a token the backend refuses shows the sign-in screen…", "signed in, a reload and a new tab stay signed in" (replaced by "a reload stays on the page, with no sign-in"), "other tabs show the sign-in screen straight away" (no tabs, no sign-in), the "signed out", "signing out" and "signed in through the screen" groups, and the three "signing out" tests: no sign-in, sign-out or teammates. New: "the app is signed in as its one user, and names no one else" and "every record, the sample data too, is added by the one user".
- `security`: "every API route refuses a request without a good token, through either server", "the token travels in a header, never a cookie" (replaced by "the API calls carry no token and no cookie, and the page keeps none"), the six "a page from `<origin>` isn't allowed to read replies" and six "…to write" tests, "a wrong host is refused, whichever server it reaches", "the local addresses are what's accepted" and "the servers can't be reached from another computer": there are no tokens, servers, hosts or CORS. Replaced by "the app has no network port open" and "a link to a web address or an email opens in the system's browser or mail app, never in the app's window".
- `security` "in a real browser, a page from another local address can't reach anything" is now "the app can't reach another address: a read, a write and a file from another address all fail".
- `security` "files outside the frontend aren't served, however the address is written", "a database file is never served…" and "the app's own files are still served" keep their checks, reading through the app's own address. The Vite-only forms (`/@fs`, `?raw`) stay in the list, and a browser tidies `/../` itself, so the forms with `..%2f` and `..%5c` stand in for it. "the app's own files are still served" reads the built script where it read `/src/main.tsx`.
- `start` "a taken port stops the start with a plain message" and "a port taken only on the other local address stops the start too": the app uses no port.

## Removing the Python backend and the sign-in code

Python, uv, Render and Supabase are gone, so the tests that only existed for them are gone too.

### Removed

- All of `backend/tests/*.py` (the Python backend's pytest tests). Every one had already been moved to `desktop/backend/**/*.test.ts` or `e2e/`, as listed above. `backend/tests/characterization/` and `backend/reference/recordings/` stay, because the parity and PDF tests read them.
- `frontend/src/components/SignIn.test.tsx` and `lib/session.test.ts`: the sign-in screen and the stored session no longer exist.
- `lib/api.test.ts`: the "signing in" group (token sent, 401 handling, session ended) and the "shared app" connection message. The one connection message ("Can't reach Accountable. Check that it's still running.") keeps its test.
- `UserMenu.test.tsx`: "signs out…". `App.test.tsx`: the "signed out" group, and "Sign in" as the first screen. `main.test.tsx`: the sign-in step.
- `crm/queries.test.tsx`: "a move still on its way when its session ends" and the shared-app tick message.
- `products/pages/Products.test.tsx`: "archiving, then signing out".
- `scripts/start.test.mjs`, and in `scripts/setup.test.mjs`, `test-report.test.mjs` and `agent-hooks.test.mjs` the tests of uv (`uvProblem`, the uv guard hook), of the shared app's start (`isReady`, `localEnv`) and of reading pytest results (`readPytest`).

### Added

- `App.test.tsx`: "follows the device from the start when System is saved".
- The desktop backend's Vitest run has a coverage threshold of 80% (`desktop/vitest.config.ts`), as `INTENT.md` asks. It stands at about 95% of lines.
