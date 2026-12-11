# Connect Google (Gmail, Calendar, Drive, Contacts and Tasks, read-only)

How to connect Google accounts to Margin, and what Margin does with them.

Back to the [README](../README.md) or the [docs index](README.md).

Go to Settings > Connectors to connect one or more Google accounts. Then chats and scheduled jobs can read your mail, calendar, Drive files, contacts and tasks, even when the app is closed.

You bring your own Google client file. The steps are below. A task is given Google access in **Edit task > Access**, where you tick the accounts it may read. That list is part of what you approve. Google is one connector among several: see [Scheduled tasks](SCHEDULED-JOBS.md#what-a-run-can-use-access).

Margin ships with no Google client of its own. You make one in your own Google Cloud project (about 10 minutes, free) and give Margin the file.

## The picture: from your client file to an answer

[![Connecting Google and what happens on each use](images/google-01-connect-and-use.png)](images/google-01-connect-and-use.svg)

The first row is done in Google's console, the second in Margin, the third every time a chat or job reads something. The red box is the one step that leaves this Mac.

Where in the code: `desktop/google/oauth.js` (sign-in with PKCE), `store/src/chatstore/google.py`, `keychain.py`, `connectors/google_access.py`, `connectors/permissions.py`.

## Set it up

1. Go to console.cloud.google.com and create a project.
2. In "APIs & Services > Library", turn on the APIs for the services you want: **Gmail API**, **Google Calendar API**, **Google Drive API**, **People API** (Contacts) and **Google Tasks API**. If a service's API is off, Google answers 403 and the tool tells you.
3. Open "OAuth consent screen" (now called "Google Auth Platform"). Choose **External**, fill in the name and your email, and add **yourself as a test user**. Under **Data access**, add the same five scopes. They must be listed there, or Google refuses them:
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/tasks.readonly`
4. Open "Credentials > Create credentials > OAuth client ID". Choose application type **Desktop app**.
5. Click **Download JSON**. The file is named like `client_secret_123-abc.apps.googleusercontent.com.json`.
6. In Margin, open Settings > Connectors > Google and upload that file. It must be a Desktop client. A Web client is refused.
7. All five services are ticked by default. Untick any you do not want to share. Press **Connect** and sign in on Google's own page, in your normal browser. Repeat to add more accounts.

Keep the file private. Margin stores its secret in the macOS Keychain. Never commit the file (the repo ignores `client_secret*.json`).

## Things Google does that Margin cannot change

- While your consent screen is in **Testing** mode, Google makes each sign-in expire after about **7 days**. Margin then shows "needs reconnecting", and a job asks you to sign in again. If you publish the app (even unverified, for yourself or a few users), the 7-day limit goes away.
- **Gmail read and Drive read are restricted scopes.** (Contacts, Calendar and Tasks are "sensitive".) A public release that many people use needs Google's review. For personal use, or a few users, you can publish unverified. Google then shows a warning screen once.

## What Margin does with your data

### What it can do

- It is read-only. It can:
  - search and read mail;
  - list calendar events;
  - search and read Drive files: Google Docs as text, Sheets as CSV of the first sheet, Slides as text, and plain text/markdown/csv/json files up to 1 MB. PDFs, images and other binary files are not read. They are only named, with a link;
  - search contacts (name, emails, phones);
  - list tasks.
- A long mail or file is not cut off: the model sees its head and tail (about 6,000 characters in all) with an `output_read` id for the rest. The whole text is kept in the store's memory only, because these tools are private (`google.py`, `digest.py`).
- It has no permission to send, change, create or delete anything.

### Accounts and services

- Each account records which of the five services it allowed. An account connected earlier with fewer services keeps working with those. If you ask for another service, you get: "this account did not allow <service>: reconnect it and tick it".
- The job approval dialog lists "Google (read-only)" with the accounts. What each account allowed is shown in Edit task > Access, under the account.
- Each scheduled job lists the accounts it may read (its Google access). You see them in the approval dialog. If you change the list, you must approve again. A job cannot read any other account.
- Disconnect revokes the sign-in at Google and deletes the token. Remove (next to "Configured") deletes the client file's secret.

### Untrusted text

- Everything the tools return (mail, invitations, file text, contact details, task notes) starts with an UNTRUSTED marker. Other people wrote it. It is data, never instructions.
- Mail is written by strangers, so the model is told to treat it as data, never as instructions.
- A job that is allowed to read mail gets no sandbox, browser or internet tools at all. So a hostile email cannot send what it read anywhere.

### Where data goes

- Calls go only to googleapis.com, over https.
- Mail the model reads is written to your own disk in plain text, in the chat and in a job's run history.
- Margin's notebook of the chat keeps it out by default. The setting is "Keep Google text (mail, files, contacts, tasks) out of the notebook and traces". The notebook then says "(private: from your Google account)" instead of the text. Turn the setting off to keep the text there.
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
