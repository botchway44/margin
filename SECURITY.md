# Security policy

## Report a vulnerability

Please report it **privately**. Do not open a public issue.

1. Go to the repository's **Security** tab.
2. Choose **Report a vulnerability** (a private GitHub security advisory):
   https://github.com/botchway44/margin/security/advisories/new
3. Say what you found, how to repeat it, and what it could allow.

You will get a first answer within a few days. Please do not share the details with anyone else until a fix is out.
Never include real passwords, tokens or private chats in a report.

## What is in scope

Margin runs on your own computer. Reports about the app, the local store, the Electron shell, approvals for scheduled
jobs, the browser and sandbox connectors, or leaking data off the machine are welcome.

## How Margin is designed to be safe

That is a different question from reporting a bug. The design (what the model may do, how approvals work, where tokens
are kept) is explained in [docs/SECURITY.md](docs/SECURITY.md).
