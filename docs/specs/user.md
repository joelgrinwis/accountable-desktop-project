# Spec: The user

Part of the [spec](../spec.md), which has the summary, the terms, the quality rules and the index of every area file.

Accountable Desktop has one user, the person named in `INTENT.md`, Joel Grinwis. There are no accounts, no sign-in, no sign-out and no other people. The ids U1 to U16 are kept from the web app, where this file was about signing in and the team. Those that no longer apply say so, so that other files' references still land.

## Opening the app

- **U1.** The app opens straight on the Dashboard, with the top bar, and every address in it opens the page at that address, as the app's own pages, with no screen in between. There is no sign-in screen.
- **U2.** There are no accounts, passwords, sign-ups or password resets, and nothing to set up in an outside service.
- **U3.** The one user is always the same person, on every start of the app. Their name, email and initials are fixed in the app.
- **U4.** Closing the app and opening it again changes nothing about who the user is. Each window is the same user.
- **U5.** The menu has no Sign out ([N7](shell.md#app-shell)). The data's File menu entries, Start again from sample data and Start empty ([C4](running.md#running-and-keeping-data)), reload the window after they change the data, so nothing read before shows afterwards, and any message still showing goes with it.
- **U6.** Nothing ends the user's session, so no request is refused for who sent it.
- **U7.** The backend takes who made each change from the app, never from a request. No request can say it came from someone else. [Security](security.md#security) has the details.

## The user and the records

- **U8.** The user's name is Joel Grinwis, their initials are JG, the first letters of the first and last words of the name, in capitals, and their email is `joel@accountable.example`, which `INTENT.md` doesn't give, so it is made up with the reserved `.example` domain (M5). The menu button shows JG, and its menu starts with the name and email.
- **U9.** The backend keeps the user in a `users` table with one row, put there when a database is made. Every record's `created_by` and `updated_by` point at it.
- **U10.** Each organization, contact, deal, activity, product, quote and bill records that the user added it and that the user last changed it, with the times it already keeps. A change is any save that alters the record: an edit, a stage change, a move on the board, ticking or unticking a follow-up, archiving or restoring a product, sending, accepting or declining a quote, marking a bill paid or unpaid, and a won deal making its main contact a customer, which counts as a change to the contact. Accepting a quote counts as a change to its deal, and to the deal's other sent quotes that it declines (Q29). A move within a column counts, but dropping a card back where it was doesn't, and nor does a save that alters nothing, such as pressing Save in an Edit dialog with nothing changed. Changes the app makes around a save leave the other records' last change alone: renumbering the other cards in a column, and blanking a link because its record was deleted. The company settings keep who last changed them by the same rule ([B9](settings.md#saving)).
- **U11.** Stage changes record who made them, which is always the user.
- **U12.** The user added every record, the sample data included. Nobody else appears as an author anywhere.
- **U13 to U16.** Not in this app. They were the web app's made-up teammates and their sign-in screen.

Where the name shows is in [R6](records.md#record-pages), [A7](activities.md#activities-and-timelines), [S2](deals.md#stage-changes), [G11](products.md#product-page), [Q28](quotes.md#the-quote-page), [E18](bills.md#bill-page) and [B9](settings.md#saving).
