# Spec: App shell, the menu and the theme

Part of the [spec](../spec.md), which has the summary, the terms, the quality rules and the index of every area file.

## App shell

- **N1.** A top bar on every screen links to the nine sections: Dashboard, Organizations, Contacts, Deals, Pipeline, Products, Quotes, Invoices and Bills. Every section is a link of its own, never in a menu, and the bar has room for all nine at 1280px wide. It also holds the search box ([Search](search.md#search)), today's date and the menu. The app opens on the Dashboard (U1).
- **N2.** Every section and record has its own address, so refresh, back and forward all work.
- **N3.** The app is designed for 1280px wide and up, in light mode and dark mode. There's no phone layout.
- **N4.** Opening a record that no longer exists shows "This deal no longer exists" (or the matching word) with a link back to its section. So does an address that couldn't be a record, such as `/deals/abc`. An unknown address shows "This page no longer exists" with a link to the Dashboard, and keeps the top bar.
- **N5.** If the backend can't be reached, the app says so, and it never shows a blank screen. It says to check that Accountable is still running.
- **N6.** If a screen's data can't be read for any other reason, the screen says so and offers Try again. What's already showing stays, and a failed read never shows figures or an empty list as if they were real.
- **N7.** A round button at the far right of the top bar shows the user's initials (U8) and opens the menu. The menu shows their name and email, the theme (L1), Accounting with its four pages ([J15](books.md#the-accounting-pages)) and Company settings ([B2](settings.md#company-settings)). There is no Sign out (U5). Accounting is in the menu, not the top bar, so the bar keeps its nine sections.

## Theme

- **L1.** The menu offers three themes: Light, Dark and System. Light and Dark show that mode. System shows the mode the device is set to, and switches as soon as the device does, with the page open. The menu, and so the theme, is there on every screen, including the pages in N4 and while the message in N5 is showing.
- **L2.** The choice is remembered by the app's window, so it survives a refresh and a restart, and the app opens in it with no flash of the other mode first. A new install starts in Light, whatever the device's setting. The theme belongs to the window, not to the data, so Start again from sample data and Start empty leave it alone, because it isn't data.
- **L3.** Dark mode covers everything on screen: panels, tables, forms, record pages, the pipeline board, every chart, dialogs, the menu, search results, picker lists, chart tooltips, messages, and the window's own date pickers, select lists and scrollbars. The one exception is the preview of a quote or an invoice, and the Company settings page's sample, which show the paper a customer gets, so their pages stay white, in the designs' own colors ([Designs](invoices.md#designs), [Quote document](quotes.md#quote-document)).
- **L4.** Switching is instant, with no reload and no fade, and changes nothing but the colors. That includes System following the device.
- **L5.** Text in dark mode meets the same contrast rules as light mode, set out in [Color tokens](visual-design.md#color-tokens).

## Screens

### Shell

A rounded bar in the panel color across the top holds the Accountable wordmark, set in Instrument Sans, then the nine sections with icons and labels. Products has lucide-react's package icon, Quotes its file-text icon, Invoices its receipt-text icon and Bills its receipt icon, because the design reference has none for them. Below 1536px wide, the sections show their labels alone, with 8px either side of each label rather than 12px. From 1536px they have their icons and 12px, as the design reference has them. So the nine sections fit at every width from 1280px beside the widest date: at 1280 with 29px to spare, even with a 15px scrollbar, and at 1536 with 12px to spare. At 1536 with a 15px scrollbar, they leave the menu button 15px from the bar's end rather than 18px. The design reference is 1440px wide, where the sections now show their labels alone. At the right, in this order, come the search box, today's date and the menu button. The current section is a Sea Green pill with Midnight text, in both modes. At 1280px wide everything fits on one line, even the widest date, such as Nov 30, 2026, and the date never wraps. That's what sets the search box's width ([Search box and results](search.md#search-box-and-results)).

The menu button is a 32px circle in Marigold with the initials in Midnight, in the label style, in both modes. Marigold keeps it apart from the Sea Green pill of the current section. Its label for screen readers is "Menu for Joel Grinwis", with the user's name. Until the app has read who the user is, or if it can't, such as while the message in N5 shows, the button shows a person icon in place of initials and is labeled "Menu", and the menu holds the themes and Company settings without a name, so the theme can still be changed.

The menu opens below the button, lined up with its right edge, 240px wide, on the raised surface with a soft shadow, rounded like picker lists. At the top are the name in ink, semibold, and the email in muted ink. The name and email are the user's (U8). Then comes "Theme" as a label in muted ink, over Light, Dark and System, each with its lucide-react icon (sun, moon, monitor) and a check mark beside the current choice. Then comes "Accounting" as a label in muted ink, over Profit and loss, Balance sheet, Journal and Aged balances, with no icons ([Accounting links](books.md#accounting-links-in-the-menu)). Last comes Company settings, with no icon. The groups are separated by space, not lines. It's built with Radix's dropdown menu, so the arrow keys move through it, Enter or Space chooses, and Escape closes it and puts focus back on the button. Choosing a theme applies it at once and closes the menu. Choosing Company settings closes the menu and opens the [Company settings page](settings.md#company-settings-page), and choosing an Accounting link opens its [page](books.md#accounting-pages).

Messages appear at the bottom center, on the raised surface in ink, rounded like cards, with a soft shadow and no outline. Their icons are in ink too. The bar floats on the page background with space around it, so there's no line across the top of the page. Accountable has no logo of its own yet: `assets/accountable.jpg` is the course illustration. The company's logo in Company settings is for its invoices, not the app.

The [search results](search.md#search-box-and-results), the [Company settings page](settings.md#company-settings-page), the [quote pages](quotes.md#screens), the [invoice pages](invoices.md#screens) and the [bill pages](bills.md#screens) and the [Accounting pages](books.md#accounting-pages) have their own files.
