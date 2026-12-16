# Spec: Architecture and libraries

Part of the [spec](../spec.md), which has the summary, the terms, the quality rules and the index of every area file.

## Architecture

Accountable Desktop is one Electron app. It has no server and opens no network port:

```
Electron main process (desktop/main.ts)
  |  opens the window, the menu and the data file
  |  answers app://accountable/ with the built frontend, and app://accountable/api/... with the backend
  |
  +-- Window (Chromium, sandboxed, no Node)        <---- app://accountable/api/... ---->   Backend (desktop/backend/)
        React app from frontend/dist                                                          a JSON router in the same process
                                                                                              node:sqlite, in the app's own file
                                                                                              pdfkit, for quotes and invoices
                                                                                                     |
                                                                                              accountable.db (SQLite),
                                                                                              in the system's app data folder
```

The window loads its pages and calls its API on the app's own address, `app://accountable/`, which the main process handles itself, so nothing listens on a port and the window can't reach another address: every request that isn't the app's own is refused ([S3](security.md#security)). Links to web addresses and email addresses open in the system's browser or mail app. A PDF is saved through the system's Save dialog. The File menu has Start again from sample data and Start empty, each after a warning ([C4](running.md#running-and-keeping-data)).

The frontend and the backend are separate code in one app: the frontend knows only the JSON API, as it did with the web app, and the backend answers it from a router with the same routes, rules and replies as the Python backend it replaced. `backend/reference/recordings/` holds the Python backend's answer to every JSON read, and a test compares the two ([testing.md](testing.md#testing)).

```
package.json, package-lock.json   root scripts, npm workspace for frontend/
forge.config.mjs                  Electron Forge: what the installers hold and which installer each system gets
playwright.config.ts              the end-to-end tests, which start the built app
assets/                           the app's icon and the course illustration
eslint.config.js, .prettierrc.json, .prettierignore, .gitleaks.toml   settings for npm run check
lefthook.yml                      the git pre-commit hook
.claude/settings.json             the coding agent's permissions and hooks
.claude/agents/                   reviewer.md and ui-check.md, the coding agent's two subagents
.claude/skills/brand/SKILL.md     the brand skill: fonts, colors and tone
.mcp.json                         the Playwright MCP server, which ui-check uses, with a browser that keeps nothing
                                  from one start to the next
shared/                           expected-revenue-cases.json, website-cases.json, settings-cases.json,
                                  totals-cases.json, accent-cases.json and document-layout-cases.json, read by both
                                  unit test suites, and document-designs.json and document-fonts.json, which both
                                  sides draw quotes and invoices from: the designs' sizes, places, fonts and colors,
                                  each kind's own words, and the fonts' character widths
scripts/
  setup.mjs                       shared setup, used by the scripts below that start things, Node built-ins only: the
                                  Node version, npm install when it's needed, and starting processes
  dev.mjs                         npm run dev: setup, build the desktop app, open it
  make.mjs                        npm run make: builds the frontend and the app, then this system's installer
  build-desktop.mjs               builds the frontend, compiles desktop/ and copies the files it reads at run time
  copy-desktop-files.mjs          copies schema.sql and the fonts next to the compiled backend
  test.mjs                        npm test
  check.mjs                       npm run check and npm run check:quick
  e2e.mjs                         npm run e2e: chosen end-to-end tests only
  checks.mjs                      runs the layers behind all three, side by side where it can, and prints one summary
  test-plan.mjs                   how npm test shares out the machine, and which ports each run's slot and its turns use
  test-runs.mjs                   lets the test runs on one computer share it: slots, the two turns to go and their queue, who's busy, and the speed tests' turn
  test-report.mjs                 turns what each test runner wrote into the summary that ends npm test
  agent-check-on-stop.mjs         the coding agent's hook that runs npm run check:quick when it finishes a turn
  agent-guard-env.mjs             the coding agent's hook that stops any edit to .env
  agent-guard-read-only.mjs       the reviewer's hook that lets its shell run only commands that read
  agent-guard-playwright-folder.mjs   ui-check's hook that keeps the files it saves in .playwright-mcp/
  agent-hooks.mjs                 what those four hooks decide
  setup.test.mjs, test-plan.test.mjs, test-runs.test.mjs, test-report.test.mjs, agent-hooks.test.mjs, vite-watch.test.mjs
desktop/                          the Electron app, in TypeScript, compiled to desktop/dist by tsc
  main.ts                         the main process: the app:// address, the window and its safety settings, the
                                  refusal of every request that isn't the app's own, the Save dialog and the data file
  api.ts                          answers a window's /api request from the backend's router
  links.ts                        opens web and mail links in the system's browser or mail app
  menu.ts                         the File menu: Start again from sample data and Start empty, each after a warning
  data.ts                         what those two do to the data file
  backend/                        the backend: one router, and each area's routes beside its sample data (the folders
                                  below keep the areas' names, and follow the same import rules as the frontend's)
    start.ts, app.ts              opens the data file and fills a new one, and puts the areas' routes together
    http.ts                       the router, replies, errors and the clock
    database.ts, schema.sql       node:sqlite, with foreign keys on, and the tables a new file starts with
    restart.ts                    Start again from sample data and Start empty
    user.ts                       the one user (U8)
    common.ts, sql.ts, dates.ts, days.ts, months.ts, chartMonths.ts, forms.ts, validate.ts, validation.ts
                                  what every area shares: who added and changed (U10), times, the last 12 months,
                                  the checks on what's sent and the messages for fields
    search.ts                     the top bar's search, GET /search (K1 to K8)
    registry.ts, support.ts       what holds a deal or an organization from being deleted (D4), and the areas' shared reads
    sample.ts, sample-lines.ts, sample-time.ts, sampleTimes.ts
                                  what every area's sample data shares: the time a record was put down at, and the lines a
                                  won deal was sold with (M3)
    pdf.ts                        draws a laid-out quote or invoice with pdfkit, as the download both PDF routes give
    fonts/                        Instrument Sans, Instrument Serif and JetBrains Mono as TTF files, and their OFL
    crm/                          organizations, contacts, deals, activities, the dashboard, timelines, stage rules
    products/, quotes/, invoices/, bills/, books/, cashflow/, aging/
                                  each area's routes (routes.ts), rules and sample data, with its tests beside it
    company/                      the company settings, the logo, the numbers and sums quotes and invoices share, and
                                  how a document is laid out and which characters it can show
    *.test.ts                     the backend's unit tests, run by Vitest, and testing.ts and area-testing.ts, which
                                  start the backend in memory for them
backend/
  reference/recordings/           the Python backend's answer to every JSON read, for every sample record. Never changed
  tests/characterization/         the text of each quote's and invoice's PDF from the Python backend, page by page
frontend/index.html               the page, with a short script that applies the saved theme before anything draws
frontend/src/
  main.tsx, App.tsx, styles.css   styles.css holds every color, as light and dark tokens. App.tsx puts
                                  the areas together, the dashboard's one Money section included, with the cash
                                  flow's row at its top
  test-utils.tsx, test-setup.ts   the unit tests' helpers
  lib/                            fetch client, query defaults, money in dollars and in cents, reading a typed
                                  price, or an amount with a minus sign, date formatting, useToday, validation, files.ts for a file's bytes as base64
                                  and a picture's size,
                                  the saved theme, and for every area's records and forms: records.ts, with who added and
                                  changed a record and the hooks that save and delete one, saveErrors.ts, which shows a
                                  save's errors beside its fields, useCloseIfUnreadable.ts, and notify.ts, which
                                  shows messages
  components/                     Shell, AppCache (the query cache), UserMenu, DataTable, RecordPicker, LoadFailed, Chip and others,
                                  Confirm: the dialog that asks before anything that can't be undone, which
                                  ConfirmDelete builds on, RecordLayout: a record page's header, panels, the panels
                                  other areas add and who added and changed it, and Search: the top bar's search box,
                                  which knows nothing about any area's records. DataTable and RecordLayout's header
                                  take a row's or a page's own button and Delete together, and DataTable says what
                                  a filter leaves out
    MoneySection.tsx              the dashboard's Money section, a full-width row at its top, the cash flow's, as its
                                  lead, then two sides in shared rows, and the parts both sides are built from:
                                  MoneyColumn, OwingPanel, MoneyFigure and MonthsPanel
    charts/                       what any area's chart can use: ChartTooltip, useSize, and the axes' text and the top
                                  of a money axis, monthColumns.tsx, the layout the Money section's two month
                                  charts share, and lateness.ts, the five parts of how late money is with their labels
                                  and colors, which How late and the aged balances share (X12)
                                  categories.tsx, the six bill categories in order with their labels, colors and round
                                  swatch, and StackSegment, which draws a segment of a stacked column and keeps a small
                                  one tall enough to see, which the Money section's Spending by category, the
                                  Profit and loss chart and the balance sheet's bars all use
  crm/
    queries.ts, deals.ts, Timeline.tsx, searchGroups.tsx and others
    forms/                        organization, contact, deal and activity forms
    board/                        Board, Column, DealCard
    charts/                       RevenueChart, DealsWonChart, SalesFunnel, PipelineBand, and their geometry
    pages/                        one file per screen
  products/                       the price list, which never imports crm/
    queries.ts, ProductForm.tsx, searchGroups.tsx
    pages/                        Products and Product
  company/
    SettingsPage.tsx              the Company settings page and its form
    settings.ts                   the settings' type, reading and saving them, and the form's checks
    tax.ts                        the sums on quotes and invoices, as the backend does them, and reading a quantity
    layout.ts                     where everything goes on each page of a quote or an invoice, which the backend's
                                  PDF uses too, and their look from the settings
    DocumentDrawing.tsx           draws laid-out pages as SVG, for a quote's and an invoice's preview and the sample
    characters.ts                 which characters invoices can show, which the backend's PDF uses too
    DocumentsPanel.tsx            the Documents panel: design, accent color, logo, and the preview App.tsx gives it
    documentPreview.ts            the look the panel's sample is drawn in, and the type of the drawing App.tsx hands the page
    accent.ts                     the accent color's check (B20)
  quotes/                         quotes, which imports only crm/queries.ts, crm/deals.ts, products/queries.ts and
                                  company/
    queries.ts                    the quotes' types, reads and saves
    status.ts                     the statuses, a sent quote's expiry from today, their chips, and the figures above
                                  the Quotes table
    QuotePreview.tsx              a quote's preview: the quote as the layout takes it, drawn as an invoice's is
    QuoteForm.tsx                 a draft's form and its lines, the preview as it's typed, and taking a save's reply
    StatusChip.tsx                a quote's status as a chip
    panels.tsx                    the Quotes panels on a deal's and an organization's page
    dialogs.tsx                   the deal picker for New quote, and the dialogs for Mark as sent, Accept and Decline
    pages/                        Quotes and Quote
  invoices/                       invoices and payments, which imports crm/queries.ts, crm/deals.ts, products/queries.ts
                                  and company/
    queries.ts, DraftForm.tsx, PaymentForm.tsx, panels.tsx, status.ts, InvoiceChip.tsx
    QuoteInvoice.tsx              the Create invoice button and the Invoice line, which App.tsx hands to the quote page
    QuoteInvoice.test.tsx         their tests
    SampleInvoice.tsx             the made-up invoice the Company settings page shows, through App.tsx
    MoneySection.tsx              InvoicesMoney, invoices' side of the dashboard's Money section, left of bills'
    charts/                       HowLate and PaymentsChart
    pages/                        Invoices and Invoice
  bills/                          the bills from suppliers, a later area
    queries.ts                    its types, reads and saves, the Money figures, and marking a bill paid and unpaid
    status.tsx                    unpaid, overdue and paid from today, their chip, and the paid date's checks
    BillForm.tsx, MarkPaidDialog.tsx, DeleteBill.tsx, and BillsPanel.tsx, an organization's bills
    charts/                       MoneySection, with BillsMoney, bills' side of the Money section, DueTimeline and
                                  SpendingChart
    pages/                        Bills and Bill
  books/                          the Accounting pages and panels (J15 to J22, and the Balance sheet's X1 to X18), which import no other area, and which the invoice
                                  and bill pages import for their Accounting panels, as every area may import the books
    queries.ts                    its types, and reading the entries, an account's ledger and its months, keyed by the day, and the balances on a day (X10)
    EntryList.tsx                 draws entries as J17 and the Entries screen describe: the heading, the lines in Debit and
                                  Credit columns, the totals and the Reversal and Reversed chips. Journal and the panels share it
    AccountLink.tsx               an account's name as a link to its ledger
    AccountingPanel.tsx           the Accounting panel an invoice, a payment and a bill each show, which reads the entries
                                  one record made (J19) and takes the kind and the id
    useLoadMore.ts                loading a page at a time, as the end of the list scrolls into view, with a Load more button (J20)
    charts/                       BalanceChart, one account's balance by month, built from the shared tooltip, useSize and axes
    pages/                        BalanceSheet, Journal, Ledger and ProfitAndLoss, the pages
    profit/                       Profit and loss, which reads only /api/books/profit-and-loss:
      queries.ts                  its types, the read for a period and a day, and the read of the entries behind a figure
      ProfitChart.tsx             the 12 months' columns and profit line, with Recharts, and the table behind it
      Statement.tsx               the statement's rows, their amounts as buttons, and the changes
      PeriodSwitch.tsx            the Month, Quarter and Year switch and the arrows
      EntriesDialog.tsx           the entries behind a figure, with Show more
      figures.ts                  sums, the margin and the changes as words, and no sums of their own
      test-profit.ts              the tests' replies for a today of Nov 5, 2026, and the chart's size
    balance.ts                    the balance sheet's own sums, in BigInt: the 12 stops, the columns' figures, Profit
                                  to date, the totals and the difference, with no React in it
    DateSlider.tsx                the range input with the stops' month names under it
    BalanceBars.tsx               the two stacked bars, drawn with Recharts and StackSegment, and the table behind them
    BalanceColumns.tsx            the two columns of accounts and their totals, and the mark that the sides are equal
    EntriesDialog.tsx             the entries behind a figure, with Show more
    links.ts                      the four pages' addresses and labels, which App.tsx gives the menu and its routes, and the
                                  ledger's address, which has no link in the menu
  aging/                          the Aged balances page (X1 to X20), which imports no other area
    queries.ts                    its types, and reading a view for a day, keyed by the view and the day
    AgedBalances.tsx              the page: title, date picker, the Customers and Suppliers control, the legend and the
                                  views' rows, kept in the address (X8)
    AgedTable.tsx                 a view's table: each organization's row, its bar, its five parts, the items under an open
                                  row, Show 25 more and the totals row
    AgedBar.tsx                   one organization's stacked bar, with Recharts, in the part colors, and the list behind it
                                  for screen readers
    test-aged.ts                  the page's tests' replies, for a today of Nov 5, 2026, and the chart's size
  cashflow/                       the cash flow, a later area that imports no other area
    queries.ts                    its types, and reading the months and a month's list, keyed by the day
    CashFlowRow.tsx               the full-width row at the top of the Money section: the figures, the legend, the
                                  Likely deals switch, the chart and the table behind it for screen readers
    CashFlowChart.tsx             the bars, the balance line and the likely deals' band, with Recharts
    MonthDialog.tsx               what's expected in a month, with links to each invoice, bill and deal
    test-cash-flow.ts             the cash flow's tests' replies, for a today of Nov 5, 2026, and the chart's size
frontend/dist/                    the built frontend, git-ignored
desktop/dist/                     the compiled app, git-ignored
out/                              the installers `npm run make` builds, git-ignored
e2e/                              the end-to-end tests, which start the built app on a data folder of their own
```

### Layout rules

Accountable will grow from a sales CRM into a Business OS, including ERP, so the layout leaves room for the next business area and adds nothing else. `frontend/src/layout.test.ts` enforces the rules a test can check.

- **Each business area has a folder of its own, on both sides.** `crm/` holds everything specific to the sales CRM, and `products/` the price list. A later area gets a folder beside them with its own routes, rules, sample data and pages: quotes, invoices and bills have theirs, in `quotes/`, `invoices/` and `bills/` on both sides, and the cash flow has `cashflow/` and the books `books/`, which sits beside `company/` at the bottom because every area posts to it. What areas share comes from the top level of `desktop/backend/`.
- **Aged balances read the records of three areas and write nothing.** `aging/` is a later area on both sides. On the backend it reads the tables of organizations, issued invoices with their payments, and bills, and never their routes, rules or the books. It works its figures out from the records on purpose, so the books stay a separate check on them (X4). On the frontend it imports no other area: its page reads only `/api/aged-balances/...`, and the links to organizations, invoices and bills are plain addresses (J15).
- **Imports between areas go one way.** `crm/`, `products/`, `company/` and `books/` are the first areas, and import no other area but `company/` and `books/`, so `crm/` never imports `products/`, and none of them ever imports a later area. `books/` imports only the top level, and so never `company/`, which is why `company/` can post the opening balance to it (J7). A later area may import `books/post.ts` too, and nothing else of `books/`, to post its entries inside its own transaction. A later area builds on the first areas, and on the frontend may import only `crm/queries.ts` and `products/queries.ts`, for their types and reads, and `crm/deals.ts`, such as which stages are open. Later areas never import each other, with one exception, in one direction: `invoices/` may read an accepted quote, its lines and its fixed Prepared for when making an invoice from it (V33), so the route is `POST /api/invoices/from-quote/{quote_id}`, and the quote's page learns of its invoice from `/api/invoices?quote_id=7` and is handed its Create invoice button and invoice line by `App.tsx` (Q38). The cash flow reads every area's money without importing any of them: each area that moves money gives the backend its cash, and the cash flow's routes read them. On the frontend, `cashflow/` imports nothing from another area, and its links to invoices, bills and deals are addresses, such as `/invoices/7`.
- **A later area shows its records on the CRM's pages through `App.tsx`,** never by changing the CRM's queries or replies. A deal's quotes come from the quotes area's own route, such as `/api/quotes?deal_id=7`, in a panel the quotes area gives `App.tsx`, which hands it to the deal's page (R7). The dashboard takes sections the same way (H10). So an organization's bills come from `/api/bills?organization_id=7`, in the Bills panel, a deal's invoices from `/api/invoices?deal_id=7`, in the Invoices panel, and the Money section's cash flow row and its two sides from `/api/cash-flow`, `/api/invoices/money` and `/api/bills/dashboard`, never from `/api/dashboard`. Every area's routes start with words of their own after `/api`.
- **A later area's record can hold a deal or an organization** (D4). The area says which of its columns hold one, as a hold, and the backend hands every area's holds to the CRM's delete routes, so the CRM never names the area. Quotes give one, on `quotes.deal_id`, with the word `quote`, invoices two, on `invoices.deal_id` and `invoices.organization_id`, with the word `invoice`, and bills one, on `bills.organization_id`, with the word `bill`.
- **`company/` holds the company settings, on both sides.** It's an area beside `crm/` and `products/`. It imports only the top level, and `books/` to post the opening balance (B25), and never another area. It's the one area every other can import: later areas that need the company's details, such as quotes and invoices, can import it. `company/documents.ts` gives them the settings as saved and each document's next number, `company/tax.ts` on each side gives them the sums on their lines, `company/lines.ts` the saving of those lines, and `frontend/src/company/layout.ts` and `DocumentDrawing.tsx` their pages, in the preview, while `desktop/backend/pdf.ts` draws the same pages for the PDF, from the same layout code. The sample company is in `company/sample.ts`, and the function that fills a new data file fills it too.
- **The top level holds only what every area needs.** `user.ts` holds the one user, and `common.ts` gives every area's records the same four columns, `created_at`, `updated_at`, `created_by` and `updated_by`, and what saves and replies do with them (U10). `sample.ts` gives every area's sample data the same times of day, and puts every record down to the one user. It also gives quotes' and invoices' sample data their lines, from the price list each reads, because the two never read each other: a won deal's lines follow from its value alone, so its accepted quote and its invoice have the same ones. `validate.ts` and `validation.ts` have the field types such as names, emails, websites, ids, dollars and cents, the sums of cents that bills, invoices and the cash flow send as digits, and the errors shown beside a field. Each area keeps the messages for its own fields. The top bar's search spans every area, so `search.ts` sits at the top level too: it runs the one query and puts the results in order, and each area's own `search.ts` says what to look for in its tables. `registry.ts` lets any area's records hold a deal or an organization (D4) and any area give the cash flow its money, `months.ts` gives every area's charts by month the same 12 months, and the cash flow the 3 after them. An area can import any of these, but they never import an area. `app.ts` keeps one list of areas, so a later area joins with one entry.
- **One database setup.** All tables are in `schema.sql`, which a new data file is made from. It's the one place that says what the tables are, and the checks the database makes, foreign keys and unique names included, are the database's own.
- **An area's routes and their queries are together.** The dashboard's figures and funnel are in `crm/dashboard.ts`. Each area has a `routes.ts`, and a module beside it exists only because several files use it, as a quote's document does, which its route and the PDF both use, and each area's `search.ts` exists because the top-level `search.ts` needs it, as each area's `cash.ts` does because the cash flow needs it.
- **How quotes and invoices look is in `company/`.** The choice of design, the accent color and the logo are company settings, which `company/` keeps and checks, and both areas draw the designs, so the drawing is in `company/` too, with each kind's words in `shared/document-designs.json`. Each area builds its document's plain values, the quote's in `quotes/routes.ts` and `quotes/QuotePreview.tsx`, and the invoice's in `invoices/routes.ts` and `invoices/pages/Invoice.tsx`, and hands them to the shared layout. Each also keeps its own rules for what a new line starts from, its checks and its messages, and hands the lines to `company/lines.ts` to save. The Company settings page shows the sample invoice through a component `App.tsx` hands it, so `company/` never imports `invoices/`.
- **`components/` and `lib/` hold only what any area could use.** Anything that knows about deals or contacts goes in `crm/`, and anything that knows about products in `products/`. The search box is in `components/` and knows nothing about records: each area's `searchGroups.tsx` says what its results look like, and `App.tsx` hands them to the box and the box to the shell. `App.tsx` also gives the shell its sections, and the CRM's pages the panels and sections later areas add. What any area's chart needs, such as its tooltip and the axes' text, is in `components/charts/`, and the CRM's charts and their geometry stay in `crm/charts/`. A record page's layout, who added and last changed a record, the hooks that save and delete records, the checks on a form's fields and a save's errors shown beside them are in `components/` and `lib/`, so `products/` and any later area's pages and forms use the same ones. Among the top-level files, `components/` and `lib/`, only `App.tsx` names an area's folder, `company/` included, which it names for the Company settings route. The menu opens the page by its address, so `components/` doesn't name `company/`.
- **Only `lib/api.ts` talks to the backend,** so every reply gets the same error handling. **Messages go through `lib/notify.ts`.** ESLint refuses `toast` from Sonner anywhere else but the tests.
- **No extra layers.** No service or repository classes, base classes, generic routers that build routes for each record, or a folder per record type. Split a file when it's become hard to work in, not before.
- **Tests stay flat for now.** Nothing imports them, so moving them later costs nothing.

## Libraries

Versions were checked on 2026-10-31 for the frontend, and when the desktop app was built for the rest. Several are recent major versions, so check their current docs when working on them rather than relying on memory, especially TanStack Table 9, React Router 8, Vite 8, Vitest 5, Zod 4 and Electron.

| Job | Library |
|---|---|
| The desktop app, its installers | Electron 45, Electron Forge 8, with the deb, zip, Squirrel (Windows) and dmg makers |
| UI, build | React 19, Vite 8 |
| Pages | React Router 8 |
| Server data | TanStack Query 5 |
| Tables | TanStack Table 9, kept behind `DataTable` |
| Charts | Recharts 3 |
| Drag and drop | `@dnd-kit/core` 6 |
| Dialogs and the menu | Radix UI |
| Searchable pickers | `cmdk` with Radix Popover, because Radix has no combobox |
| Styling | Tailwind CSS 4, with the brand as theme tokens |
| Forms | React Hook Form 7, Zod 4, `@hookform/resolvers` to connect them |
| Dates | date-fns |
| Messages | Sonner 2 |
| Icons | The design reference's own icons in `components/Icon.tsx`, and lucide-react for any it doesn't show |
| Fonts | `@fontsource-variable/instrument-sans`, `@fontsource/instrument-serif`, `@fontsource-variable/jetbrains-mono` (OFL-1.1, the font files ship in the packages) |
| The data file | `node:sqlite`, which comes with Node and Electron, so nothing is compiled and no native library is installed |
| PDFs | pdfkit, for quotes and invoices, with the app's own fonts |
| Frontend tools | `typescript`, `@vitejs/plugin-react`, `@tailwindcss/vite` |
| Test tools | Vitest, `@vitest/coverage-v8`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`, `jsdom`, `unpdf`, `@playwright/test` with its Electron support |
| Code checks | Prettier, ESLint 9 with `typescript-eslint`, `eslint-plugin-react-hooks` and `eslint-plugin-jsx-a11y`, gitleaks, lefthook for the git hook |

- **Fonts:** the brand skill says Google Fonts. The npm packages hold the same fonts, so they look the same and work offline (C2).
- **Drag and drop:** `@dnd-kit/core` was last released in December 2024, though it's still by far the most used, at about 40 million downloads a week. Its successor, `@dnd-kit/react`, is active but was still at 0.5.3 when checked. Accountable uses the stable package, whose React range covers React 19.
- **Two TypeScripts:** the type check uses TypeScript 7, from `frontend/`. `typescript-eslint` can't read TypeScript 7 yet, because it has no JavaScript API, so the root has TypeScript 6.0 for ESLint and for compiling `desktop/`. When `typescript-eslint` supports 7, the root one goes.
- **ESLint 9:** `eslint-plugin-jsx-a11y` doesn't support ESLint 10 yet.
- **No migrations:** the desktop app starts from one `schema.sql`, because it has no older data files to carry forward. A later version that changes the tables would add what's needed to bring an older file along.
- **PDFs:** pdfkit is a widely used pure JavaScript library for making PDFs, and runs in Electron's Node with nothing for the system to provide. Quotes' and invoices' pages are laid out by `frontend/src/company/layout.ts`, from the same JSON as the preview, and pdfkit only draws what the layout says, with the app's own three fonts as TTF files under the OFL in `desktop/backend/fonts/`, since the npm packages hold only web fonts.
- **unpdf:** for the tests only. They read a PDF's text back to check its figures, and a cut-down font stores glyph numbers, so it takes a reader that follows the font's map back to letters.
- **Fonts in the app:** the same Fontsource files are built into `frontend/dist`, which the app serves from its own address, so it loads nothing from outside.
