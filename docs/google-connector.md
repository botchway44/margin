# Connect Google (Gmail and Calendar, read-only)

Margin ships with no Google client of its own. You make one in your own Google Cloud project (about 10 minutes, free) and give Margin the file.

## Set it up

1. Go to console.cloud.google.com and create a project.
2. In "APIs & Services > Library", enable the **Gmail API** and the **Google Calendar API**.
3. Open "OAuth consent screen". Choose **External**, fill in the name and your email, and add **yourself as a test user**.
4. Open "Credentials > Create credentials > OAuth client ID". Choose application type **Desktop app**.
5. Click **Download JSON** (a file named like `client_secret_123-abc.apps.googleusercontent.com.json`).
6. In Margin, open Settings > Connectors > Google and upload that file. It must be a Desktop client: a Web client is refused.
7. Tick Gmail and/or Calendar, press **Connect**, and sign in on Google's own page in your normal browser. Repeat to add more accounts.

Keep the file private. Margin stores its secret in the macOS Keychain; never commit it (the repo ignores `client_secret*.json`).

## Things Google does that Margin cannot change

- While your consent screen is in **Testing** mode, Google makes each sign-in expire after about **7 days**. Margin then shows "needs reconnecting" and a job asks you to sign in again. Publishing the app (even unverified, for yourself or a few users) removes the 7-day limit.
- **Gmail read is a restricted scope.** A public release that many people use needs Google's review. Personal use, or a few users, can publish unverified (Google shows a warning screen once).

## What Margin does with your data

- Read-only: it can search and read mail and list calendar events. It has no permission to send, change or delete anything.
- Sign-in tokens live in the macOS Keychain (service `margin-google`), not in a file. The page and the model never see them.
- Calls go only to googleapis.com over https. Nothing is sent anywhere else.
- Each scheduled job lists the accounts it may read. You see them in the approval dialog, and changing the list asks you to approve again. A job cannot read any other account.
- Mail is written by strangers, so the model is told to treat it as data, never as instructions.
- Disconnect revokes the sign-in at Google and deletes the token. Remove (next to "Configured") deletes the client file's secret.
