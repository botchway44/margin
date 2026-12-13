# Connect Google (Gmail, Calendar, Drive and its Sheets, Contacts and Tasks; reading, plus changing Sheet cells after you approve)

How to connect Google accounts to Margin, and what Margin does with them.

Back to the [README](../README.md) or the [docs index](README.md).

Go to Settings > Connectors to connect one or more Google accounts. Then chats and scheduled jobs can read your mail, calendar, Drive files (including every tab of your Google Sheets), contacts and tasks, even when the app is closed.

You bring your own Google client file. The steps are below. A task is given Google access in **Edit task > Access**, where you tick the accounts it may read. That list is part of what you approve. Google is one connector among several: see [Scheduled tasks](SCHEDULED-JOBS.md#what-a-run-can-use-access).

Margin ships with no Google client of its own. You make one in your own Google Cloud project (about 10 minutes, free) and give Margin the file.

## The picture: from your client file to an answer

[![Connecting Google and what happens on each use](images/google-01-connect-and-use.png)](images/google-01-connect-and-use.svg)

The first row is done in Google's console, the second in Margin, the third every time a chat or job reads something. The red box is the one step that leaves this Mac.

Where in the code: `desktop/google/oauth.js` (sign-in with PKCE), `store/src/chatstore/google.py`, `google_sheets.py` (the Sheets tools), `google_errors.py` (what a Google error means), `keychain.py`, `connectors/google_access.py`, `connectors/permissions.py`.

## Set it up

1. Go to console.cloud.google.com and create a project.
2. In "APIs & Services > Library", turn on the APIs for the services you want: **Gmail API**, **Google Calendar API**, **Google Drive API**, **Google Sheets API** (needed to read the tabs of a Sheet), **People API** (Contacts) and **Google Tasks API**. If a service's API is off, Google answers 403 and the tool says which API to switch on and where (it does not ask you to reconnect). A newly switched-on API can take a few minutes to work.
3. Open "OAuth consent screen" (now called "Google Auth Platform"). Choose **External**, fill in the name and your email, and add **yourself as a test user**. Under **Data access**, add the same five scopes (reading Sheets needs no scope of its own: `drive.readonly` covers it), plus a sixth only if you want to let Margin change cells. They must be listed there, or Google refuses them:
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/tasks.readonly`
   - `https://www.googleapis.com/auth/spreadsheets` (only for "Sheets: edit"; this one can change data)
4. Open "Credentials > Create credentials > OAuth client ID". Choose application type **Desktop app**.
5. Click **Download JSON**. The file is named like `client_secret_123-abc.apps.googleusercontent.com.json`.
6. In Margin, open Settings > Connectors > Google and upload that file. It must be a Desktop client. A Web client is refused.
7. The five reading services are ticked by default; "Sheets: edit" is off and stays off until you tick it. Untick any you do not want to share. Press **Connect** and sign in on Google's own page, in your normal browser. Repeat to add more accounts.

Keep the file private. Margin stores its secret in the macOS Keychain. Never commit the file (the repo ignores `client_secret*.json`).

## Things Google does that Margin cannot change

- While your consent screen is in **Testing** mode, Google makes each sign-in expire after about **7 days**. Margin then shows "needs reconnecting", and a job asks you to sign in again. If you publish the app (even unverified, for yourself or a few users), the 7-day limit goes away.
- **Gmail read and Drive read are restricted scopes.** (Contacts, Calendar and Tasks are "sensitive".) A public release that many people use needs Google's review. For personal use, or a few users, you can publish unverified. Google then shows a warning screen once.

## What Margin does with your data

### What it can do

- It reads everything. The one thing it can change is the cells of a Google Sheet, with `sheets_update`, only after you approve each change in a window on your Mac ("Changing cells" below). It can:
  - search and read mail;
  - list calendar events;
  - search and read Drive files: Google Docs as text, Slides as text, and plain text/markdown/csv/json files up to 1 MB. A Google Sheet read with `drive_read` is only its first tab as CSV. PDFs, images and other binary files are not read. They are only named, with a link;
  - read Google Sheets live, tab by tab, with `sheets_info`, `sheets_read` and `sheets_search` (below);
  - search contacts (name, emails, phones);
  - list tasks.
- A long mail or file is not cut off: the model sees its head and tail (about 6,000 characters in all) with an `output_read` id for the rest. The whole text is kept in the store's memory only, because these tools are private (`google.py`, `digest.py`).
- It has no permission to send, create or delete anything, and it changes nothing but Sheet cells.

### Google Sheets

An account that allowed **Drive** can also use the Sheets tools. There is no sixth tick and no reconnect: `drive.readonly` already covers reading through the Sheets API. You only need the **Google Sheets API** switched on in the same Cloud project as your client file (step 2).

- `sheets_info` (account, id or url): the title, and every tab with its name, its numeric sheetId (the `gid` in the link), its size in rows and columns (the grid's size, not the last filled row), whether it is hidden or only a chart, and the merged and protected ranges. You can paste the link from the browser instead of an id.
- `sheets_read` (account, id or url, tab, range, max_rows): the cells you ask for, as a person sees them (dates and numbers formatted, a formula as its result). Every line starts with the sheet's real row number, so "row 296" means row 296, and the header row is always shown. Give a tab, an A1 range (`A296:O296`, `'Full time'!A1:C20`), or both. A link with `#gid=...` means that tab; with nothing else, the first tab.
- `sheets_search` (account, id or url, query, tab, column, max_hits): finds rows that contain some text (not case-sensitive, part of a cell is enough). Without `tab` it searches every tab, hidden ones too, in one call; the answer names the tab, the row, the matching cell and the whole row, and always lists what was searched, so "not found" can be trusted. `column` takes a letter or a header name.
- Limits that keep one call small, whatever the sheet's size: 10,000 cells per read (the reply names the next range to ask for), 200,000 cells per search, sent to Google in requests of about 50,000 cells (a bigger tab is searched up to that point and the answer says where to continue; if one answer is still too large the search stops there and says so), about 6,000 characters shown (the rest is one `output_read` away), and a cell is cut at 2,000 characters.
- Google allows 60 Sheets requests per minute per user. Margin allows itself 50 per account per minute (chats and jobs together) and answers at once, with the number of seconds to wait, when that is used up. After a 429 from Google it retries once, then says so. Tab structure is remembered for a minute, so a read after `sheets_info` costs one request.
- A tab name or header cell that appears in an error message starts with the same UNTRUSTED line, because whoever can edit the sheet wrote it. The header row is never a search hit.
- A job that may read an account's Drive may read its Sheets. Sheets text is untrusted like every Google reply, and it stays out of the notebook and traces like the rest of Google's text.
- These tools were tested here against a stand-in for Google, not against the real Sheets API.

### Changing cells (`sheets_update`)

- Needs the per-account service **Sheets: edit** (scope `spreadsheets`), off by default, and the **Google Sheets API** switched on. An account without it gets the usual reconnect tag: `[reconnect: <email> sheets_edit]`.
- The model proposes up to 10 single cells (`cell` like `B7`, optional `tab`, plain `value` of at most 300 characters). Nothing is written yet: the store reads the cells and keeps a fixed "prepared change" (before and after for every cell). The chat shows it as a **card** under the tool call: the spreadsheet's title, the tab and account, and for each cell its address with what it holds now (muted) and what it will hold, with **Approve** and **Deny**. More than 8 cells show the first 5, "and N more" and a **Review all N** button that opens every cell in a dialog (you never approve cells you could not see). The card is drawn from the store's record, never from the model's words, and it cannot approve by itself: **Approve** only asks the Margin desktop app to open its own window (below). After it the card says "Written at 14:02." with an **Undo** button, or "Changed since you looked: nothing was written." with the cell's new value, "Cancelled", "Expired", or, if Margin was restarted, "this request is gone. Ask again." (a prepared change is kept in memory only).
- The change is written only after you approve it in a native window of the Margin desktop app. The app signs the exact change with the same key as job approvals (a different message prefix, so a job approval cannot be reused). The page cannot approve: the approve route needs the desktop app's pairing token AND a signature made with the app's private key. The pairing token alone is not the gate (a local program can ask the store for it); the signature is, and only the app holds that key.
- On approve the store re-reads the cells. If any differs from the "before" it showed (someone edited, or the tab was renamed), nothing is written and the change is marked stale. One approval writes once. A change expires after 10 minutes, and is forgotten after 6 hours.
- Values are plain text (RAW): `5` becomes a number, `true` a boolean, anything else text. A value starting with `=`, `+`, `-` or `@` is refused, after leading spaces and invisible characters (zero-width, Hangul and braille blanks, combining marks) are ignored, and full-width forms, the real minus sign and the heavy plus count as the plain ones. This is on purpose, so a phone number like `+233...` is refused too: write it without the plus, or ask the person to type it in the sheet. (No formulas, no `=IMPORTDATA`; give a number as a number.) The model cannot change formats, add or delete tabs, rows or columns, or clear a sheet.
- Undo: the last 20 writes per chat can be undone (kept in memory only; a restart forgets them). The **Undo** button on the "Written" card makes a new change that is shown in the same card layout ("Undo: put back 3 cells") with its own Approve and Deny. Undo is a new change that needs its own approval, and it too is checked against what the sheet holds now. It writes plain text only, so a cell that held a formula comes back as text, not as a formula (the approval window says so).
- Limits: 3 waiting changes per chat, 50 in the store, 200 cells per chat per minute, and the shared 50 Sheets requests per minute per account.
- The permission for `sheets_update` is **Needs approval** or **Blocked** only; the store refuses Always allow, and its menus (Connectors > Google > Permissions, and the tool's own page) do not offer it. It sits under "Can change things". Needs approval does not add a second "Allow once" card: the approval is the desktop app's own window, which the card only opens. The model is only offered the tool when some connected account ticked Sheets: edit, and the page sends the chat's id with the call so the change, its Deny and its Undo belong to that chat (another chat's change is "no such change").
- When the dialog is open, Margin's desktop app shows one window at a time: a second change waits until you answer the first. Jobs cannot write: the tool is not offered to a job, a saved job cannot list it, the run refuses it and the tool itself refuses a call with no chat.
- The log lines (source `tools`, like the other Google tools) hold ids, the account's email, counts and cell numbers, never values or the sheet's text.

### Accounts and services

- Each account records which of the six services it allowed. An account connected earlier with fewer services keeps working with those. If you ask for another service, you get: "this account did not allow <service>: reconnect it and tick it (<email>) [reconnect: <email> <service>]". The last part is a tag the chat page reads: under that error it shows a card with the button "Reconnect with <service>" (an expired sign-in ends with `[reconnect: <email>]` and the card says Reconnect). The button opens the same dialog as Connectors > Google > account menu > Reconnect: the tick list first (what the account allows now is ticked, the rest are free to tick, and the service in the error is pre-ticked), then Continue starts the sign-in. After it the card says "Reconnected. Ask again."; it does not run the tool again. A job that hits the same error leaves a note "Reconnect <email> with <service>". One check in `google_errors.py` decides what a 403 means. Only a missing permission says reconnect. A used-up quota and an unknown reason are said as they are. An API that is switched off says which API to enable and where. An account that cannot open one spreadsheet is told to ask its owner to share it.
- The job approval dialog lists "Google (read-only)" with the accounts. What each account allowed is shown in Edit task > Access, under the account.
- Each scheduled job lists the accounts it may read (its Google access). You see them in the approval dialog. If you change the list, you must approve again. A job cannot read any other account.
- Disconnect revokes the sign-in at Google and deletes the token. Remove (next to "Configured") deletes the client file's secret.

### Untrusted text

- Everything the tools return (mail, invitations, file text, spreadsheet cells, contact details, task notes) starts with an UNTRUSTED marker. Other people wrote it. It is data, never instructions.
- Mail is written by strangers, so the model is told to treat it as data, never as instructions.
- A job that is allowed to read mail gets no sandbox, browser or internet tools at all. So a hostile email cannot send what it read anywhere.

### Where data goes

- Calls go only to googleapis.com, over https.
- Mail the model reads is written to your own disk in plain text, in the chat and in a job's run history.
- Margin's notebook of the chat keeps it out by default. The setting is "Keep Google text (mail, files, spreadsheets, contacts, tasks) out of the notebook and traces". The notebook then says "(private: from your Google account)" instead of the text. Turn the setting off to keep the text there.
- The traces sent to Phoenix leave out Google tool inputs and results.

### Sign-in tokens and the Keychain

- Sign-in tokens live in the macOS Keychain (service `margin-google`), not in a file. The Keychain protects them from other users, backups and a stolen disk.
- It does not protect them from a program running as you. If you let the model run shell commands on your Mac, treat Google access as open to it too. Margin blocks the obvious `security` commands, but a shell is a shell. Turn the host shell tool off if that matters to you.
- The Keychain entry can be read by any program running as you (it can run `security find-generic-password`). We tried a Keychain option that makes macOS ask first (`-T ""`) and rejected it. It also makes the store's own read ask every time, which would stop scheduled jobs that run with the app closed. So the weakness stays, and is stated here instead.

### The page token

The routes that change Google accounts or use them need a **page token**. These are disconnect, the tool call, and uploading or removing the client file.

- The store makes a new random token each time it starts. It gives the token only to a request from the app's own page.
- For that, the request's `Origin` must be on the store's allowed list. It must be addressed to 127.0.0.1 or localhost. The browser must say it is `same-origin` or `same-site`.
- The page keeps the token in memory and sends it as `x-margin-ui`. A missing, empty or wrong token gets 403 (one check for every route: `pagetoken.py`).
- The sign-in step has its own pairing token with the desktop app.
- **What this stops:** other websites, and other programs on this Mac that do not load the page from its origin. They cannot get the token, and a plain request to the routes is refused.
- **What it does not stop:** a program running as you that can load the app's page itself (a browser or script that sets the same headers can ask for the token the way the page does), or that can read the Keychain. It narrows who can reach the routes. It is not a lock against code running as you.
