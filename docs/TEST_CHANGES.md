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
- PDF tests (`test_quote_pdf`, `test_invoice_pdf`, `test_quote_invoice_pdfs`, `test_document_layout`, `test_document_fonts`): they belong to the PDF thread.

### Not yet ported

Some Python tests in these areas are still only covered by the recordings, which all pass: `test_quote_invoice`, `test_quote_invoice_figures`, `test_quote_invoice_numbers`, `test_invoice_figures` and the sample-data tests. The new tests above cover their rules through the routes.
