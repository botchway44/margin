# Connect Google (Gmail, Calendar, Drive and its Sheets, Contacts and Tasks; reading, plus changing Sheet cells after you approve)

How to connect Google accounts to Margin, and what Margin does with them.

Back to the [README](../README.md) or the [docs index](README.md).

Settings > Connectors connects one or more Google accounts. Chats and scheduled jobs can then read mail, calendar, Drive files (every tab of a Sheet), contacts and tasks, even with the app closed. A task gets access in **Edit task > Access**, where you tick the accounts it may read; that list is part of what you approve ([Scheduled tasks](SCHEDULED-JOBS.md#what-a-run-can-use-access)).

Margin ships no Google client. You make one in your own Google Cloud project (about 10 minutes, free) and give Margin the file.

[![Connecting Google and what happens on each use](images/google-01-connect-and-use.png)](images/google-01-connect-and-use.svg)

Row 1 is Google's console, row 2 Margin, row 3 every read. The red box is the one step that leaves this Mac. Code: `desktop/google/oauth.js` (PKCE sign-in), `store/src/chatstore/google.py`, `google_sheets.py`, `google_errors.py`, `keychain.py`, `connectors/google_access.py`, `connectors/permissions.py`.

## Set it up

1. Create a project at console.cloud.google.com.
2. "APIs & Services > Library": turn on **Gmail API**, **Google Calendar API**, **Google Drive API**, **Google Sheets API**, **People API** (Contacts) and **Google Tasks API** as needed. If one is off, Google answers 403 and the tool says which to switch on. A new API can take minutes.
3. "OAuth consent screen" (Google Auth Platform): choose **External**, add **yourself as a test user**, and under **Data access** list these scopes or Google refuses them (Sheets reading needs none of its own; `drive.readonly` covers it):
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/tasks.readonly`
   - `https://www.googleapis.com/auth/spreadsheets` (only for "Sheets: edit"; it can change data)
4. "Credentials > Create credentials > OAuth client ID", type **Desktop app**; **Download JSON** (`client_secret_…json`).
5. In Margin, Settings > Connectors > Google, upload it (a Web client is refused). The five reading services are ticked; "Sheets: edit" is off until you tick it. Press **Connect**, sign in on Google's page in your normal browser. Repeat for more accounts.

Keep the file private: Margin stores its secret in the macOS Keychain, and the repo ignores `client_secret*.json`.

## Things Google does that Margin cannot change

- In **Testing** mode each sign-in expires after about **7 days** ("needs reconnecting"). Publishing the app, even unverified, removes the limit.
- **Gmail read and Drive read are restricted scopes** (Contacts, Calendar, Tasks "sensitive"). A public release needs Google's review; for personal use publish unverified (one warning screen).

## What Margin does with your data

### What it can do

- Reads: search and read mail; list calendar events; search and read Drive files (Docs and Slides as text, text/markdown/csv/json up to 1 MB; `drive_read` of a Sheet gives only its first tab as CSV; PDFs, images and other binaries are only named with a link); Sheets tab by tab; contacts (name, emails, phones); tasks.
- The one thing it can change is Sheet cells, with `sheets_update`, only after you approve each change in a window on your Mac. It cannot send, create or delete anything else.
- A long mail or file shows head and tail (about 6,000 characters) with an `output_read` id for the rest; the full text stays in the store's memory only (`google.py`, `digest.py`).

### Google Sheets

Any account that allowed **Drive** can use the Sheets tools (no extra tick or reconnect) once the **Google Sheets API** is on (step 2). A pasted browser link works instead of an id.

- `sheets_info`: title and every tab (name, numeric sheetId = the `gid`, grid size, hidden or chart-only, merged and protected ranges).
- `sheets_read` (tab, A1 range, max_rows): cells as a person sees them (formatted, formulas as results). Lines start with the real row number and the header row is always shown. `#gid=...` means that tab; with nothing else, the first tab.
- `sheets_search` (query, tab, column, max_hits): finds rows containing text (not case-sensitive, partial). Without `tab` it searches every tab, hidden ones too, and lists what was searched so "not found" can be trusted. `column` takes a letter or header name.
- Limits per call: 10,000 cells per read (the reply names the next range); 200,000 cells per search, sent to Google in requests of about 50,000 (a bigger tab is searched up to that point and the answer says where to continue); about 6,000 characters shown (rest via `output_read`); a cell is cut at 2,000 characters.
- Google allows 60 Sheets requests per minute per user. Margin allows 50 per account per minute (chats and jobs together), answers at once with the seconds to wait, and after a Google 429 retries once. Tab structure is cached a minute.
- Tab names and header cells in errors carry the UNTRUSTED line (whoever edits the sheet wrote them). The header row is never a search hit. A job that may read an account's Drive may read its Sheets; the text stays out of the notebook and traces.
- Tested against a stand-in for Google, not the real Sheets API.

### Changing cells (`sheets_update`)

- Needs the per-account service **Sheets: edit** (scope `spreadsheets`, off by default) and the Sheets API on. Without it: `[reconnect: <email> sheets_edit]`.
- The model proposes up to 10 single cells (`cell` like `B7`, optional `tab`, plain `value` up to 300 characters). Nothing is written: the store reads the cells and keeps a fixed "prepared change" (before and after per cell). The chat shows a **card** (sheet title, tab, account, each cell's old and new value) with **Approve** and **Deny**. Over 8 cells it shows 5, "and N more" and **Review all N** (you never approve cells you could not see). The card is drawn from the store's record, never the model's words, and cannot approve itself: **Approve** only asks the desktop app to open its own window. Afterwards it shows Written (with **Undo**), "Changed since you looked: nothing was written.", Cancelled, Expired, or, after a restart, "this request is gone. Ask again." (prepared changes live in memory only).
- Writing needs approval in the desktop app's native window. The app signs the exact change with the job-approval key (different message prefix, so a job approval cannot be reused). The page cannot approve: the route needs the app's pairing token AND the signature; the token alone is not the gate (a local program can ask for it), only the app holds the key.
- On approve the store re-reads the cells; if any differs from "before" nothing is written and the change is marked stale. One approval writes once. A change expires after 10 minutes and is forgotten after 6 hours.
- Values are plain text (RAW): `5` becomes a number, `true` a boolean, else text. A value starting with `=`, `+`, `-` or `@` is refused (after ignoring leading spaces and invisible characters; full-width forms, the real minus and heavy plus count as plain). Deliberate, so `+233...` is refused too: drop the plus or type it yourself. No formulas, no `=IMPORTDATA`. The model cannot change formats, add or delete tabs, rows or columns, or clear a sheet.
- Undo: the last 20 writes per chat (memory only). It is a new change with its own Approve and Deny, checked against the sheet's current values; it writes plain text, so a former formula comes back as text (the window says so).
- Limits: 3 waiting changes per chat, 50 in the store, 200 cells per chat per minute, the shared 50 requests per minute per account.
- Permission for `sheets_update` is **Needs approval** or **Blocked** only (the store refuses Always allow; menus do not offer it), under "Can change things". No second "Allow once" card. The tool is offered only when a connected account ticked Sheets: edit; the page sends the chat's id so the change, Deny and Undo belong to that chat.
- One approval window at a time; a second change waits. Jobs cannot write: the tool is not offered, a saved job cannot list it, the run refuses it, and a call with no chat is refused.
- Logs (source `tools`) hold ids, email, counts and cell numbers, never values.

### Accounts and services

- Each account records which of the six services it allowed; older accounts keep working with theirs. Asking for another gives "this account did not allow <service>: reconnect it and tick it (<email>) [reconnect: <email> <service>]". The chat page reads the tag and shows a "Reconnect with <service>" card that opens the Connectors > Google > Reconnect dialog (tick list first, service pre-ticked, then Continue). After it: "Reconnected. Ask again." (the tool is not re-run). A job hitting this leaves a note. An expired sign-in ends `[reconnect: <email>]`.
- One check in `google_errors.py` decides what a 403 means: only a missing permission says reconnect; used-up quota and unknown reasons are said as they are; an API that is off says which to enable; a spreadsheet the account cannot open says to ask its owner to share it.
- Each job lists the accounts it may read (shown in the approval dialog and Edit task > Access); changing the list needs a new approval. A job cannot read any other account.
- Disconnect revokes the sign-in at Google and deletes the token. Remove (next to "Configured") deletes the client file's secret.

### Untrusted text

Everything the tools return (mail, invitations, file text, cells, contacts, task notes) starts with an UNTRUSTED marker and is data, never instructions. A job allowed to read mail gets no sandbox, browser or internet tools, so a hostile email cannot send what it read anywhere.

### Where data goes

- Calls go only to googleapis.com over https.
- Mail the model reads is saved in plain text on your disk, in the chat and a job's run history.
- By default the notebook keeps Google text out ("(private: from your Google account)"): setting "Keep Google text (mail, files, spreadsheets, contacts, tasks) out of the notebook and traces". Turn it off to keep the text. Traces sent to Phoenix leave out Google tool inputs and results.

### Sign-in tokens and the Keychain

- Tokens live in the macOS Keychain (service `margin-google`), not a file: safe from other users, backups and a stolen disk.
- NOT safe from a program running as you (`security find-generic-password`). If the model can run shell commands, treat Google access as open to it; Margin blocks the obvious `security` commands but a shell is a shell. Turn the host shell tool off if that matters.
- We tried a Keychain option that makes macOS ask first (`-T ""`) and rejected it: it also makes the store's own read ask every time, stopping scheduled jobs with the app closed. The weakness stays.

### The page token

Routes that change or use Google accounts (disconnect, the tool call, uploading or removing the client file) need a **page token**.

- The store makes a new random token each start and gives it only to a request from the app's own page: `Origin` on the allowed list and addressed to 127.0.0.1 or localhost, and `same-origin` or `same-site`. The page sends it as `x-margin-ui`; a missing or wrong token gets 403 (`pagetoken.py`). Sign-in has its own pairing token with the desktop app.
- **Stops:** other websites and programs that do not load the page from its origin.
- **Does not stop:** a program running as you that loads the page itself or sets the same headers, or reads the Keychain. It narrows who can reach the routes; it is not a lock against code running as you.
