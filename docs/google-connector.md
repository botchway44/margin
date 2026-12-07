# Connect Google (Gmail, Calendar, Drive, Contacts and Tasks, read-only)

How to connect Google accounts to Margin, and what Margin does with them. Back to the [README](../README.md).

Settings > Connectors lets you connect several Google accounts so chats and scheduled jobs can read mail, calendar, Drive files, contacts and tasks, with the app closed. You bring your own Google client file: the steps are below. A job lists the accounts it may read; they are part of what you approve.

Margin ships with no Google client of its own. You make one in your own Google Cloud project (about 10 minutes, free) and give Margin the file.

## Set it up

1. Go to console.cloud.google.com and create a project.
2. In "APIs & Services > Library", enable the APIs for the services you want: **Gmail API**, **Google Calendar API**, **Google Drive API**, **People API** (Contacts) and **Google Tasks API**. A service whose API is off answers 403 and the tool says so.
3. Open "OAuth consent screen" (now "Google Auth Platform"). Choose **External**, fill in the name and your email, and add **yourself as a test user**. Under **Data access**, add the same five scopes (they must be listed there or Google refuses them):
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/calendar.readonly`
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/tasks.readonly`
4. Open "Credentials > Create credentials > OAuth client ID". Choose application type **Desktop app**.
5. Click **Download JSON** (a file named like `client_secret_123-abc.apps.googleusercontent.com.json`).
6. In Margin, open Settings > Connectors > Google and upload that file. It must be a Desktop client: a Web client is refused.
7. All five services are ticked by default (untick any you do not want to share), press **Connect**, and sign in on Google's own page in your normal browser. Repeat to add more accounts.

Keep the file private. Margin stores its secret in the macOS Keychain; never commit it (the repo ignores `client_secret*.json`).

## Things Google does that Margin cannot change

- While your consent screen is in **Testing** mode, Google makes each sign-in expire after about **7 days**. Margin then shows "needs reconnecting" and a job asks you to sign in again. Publishing the app (even unverified, for yourself or a few users) removes the 7-day limit.
- **Gmail read and Drive read are restricted scopes** (Contacts, Calendar and Tasks are sensitive). The Testing-mode text above covers it: A public release that many people use needs Google's review. Personal use, or a few users, can publish unverified (Google shows a warning screen once).

## What Margin does with your data

- Read-only: it can search and read mail, list calendar events, search and read Drive files (Google Docs as text, Sheets as CSV of the first sheet, Slides as text, plain text/markdown/csv/json files up to 1 MB; PDFs, images and other binaries are not read, only named with a link), search contacts (name, emails, phones) and list tasks. Every answer is cut at 20,000 characters. It has no permission to send, change, create or delete anything.
- Each account records which of the five services it granted. An account connected earlier with fewer keeps working with those; asking for another service says "this account did not allow <service>: reconnect it and tick it". The job approval dialog lists only the services the job's accounts actually granted.
- Everything the tools return (mail, invitations, file text, contact details, task notes) starts with an UNTRUSTED marker: it was written by other people and is data, never instructions.
- Sign-in tokens live in the macOS Keychain (service `margin-google`), not in a file. The Keychain protects them from other users, backups and a stolen disk. It does not protect them from a program running as you: if you let the model run shell commands on your Mac, treat Google access as available to it too (Margin blocks the obvious `security` commands, but a shell is a shell). Turn the host shell tool off if that matters to you.
- A job that is allowed to read mail gets no sandbox, browser or internet tools at all, so a hostile email cannot send what it read anywhere.
- Calls go only to googleapis.com over https. Mail the model reads is written to your own disk in plain text in the chat and in a job's run history. Margin's notebook of the chat keeps it out by default (the setting "Keep Google text (mail, files, contacts, tasks) out of the notebook and traces"; the notebook then says "(private: from your Google account)" in place of the text; turn it off to keep the text there). The traces sent to Phoenix leave Google tool inputs and results out.
- Each scheduled job lists the accounts it may read. You see them in the approval dialog, and changing the list asks you to approve again. A job cannot read any other account.
- Mail is written by strangers, so the model is told to treat it as data, never as instructions.
- Disconnect revokes the sign-in at Google and deletes the token. Remove (next to "Configured") deletes the client file's secret.
- The routes that change Google accounts or use them (disconnect, the tool call, uploading or removing the client file) need a **page token**. The store makes a new random one each time it starts and gives it only to a request from the app's own page: its `Origin` must be on the store's allowed list, the request must be addressed to 127.0.0.1 or localhost, and the browser must say it is `same-origin` or `same-site`. The page keeps it in memory and sends it as `x-margin-ui`; a missing or wrong token gets 403. The sign-in step has its own pairing token with the desktop app.
  - **What this stops:** other websites, and other programs on this Mac that are not loading the page from its origin (they cannot get the token, and a plain request to the routes is refused).
  - **What it does not stop:** a program running as you that can load the app's page itself (a browser or script that sets the same headers can ask for the token the way the page does), or read the Keychain. It narrows who can reach the routes; it is not a lock against code running as you.
- The Keychain entry is readable by any program running as you (it can run `security find-generic-password`). A Keychain option that makes macOS ask first (`-T ""`) was tried and rejected: it also makes the store's own read prompt every time, which would stop scheduled jobs that run with the app closed. So the weakness stays and is stated here instead.
