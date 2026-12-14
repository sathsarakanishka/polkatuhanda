# Polkatu Handa Manager

An offline-first Windows desktop manager for **Polkatu Handa Restaurant** in Anuradhapura. It keeps order-taking and restaurant records in a local SQLite database. The app uses Electron with a sandboxed renderer and a narrow, validated IPC API for database and operating-system actions.

## Build and run

Use Windows 10 or 11 and Node.js 22.5 or later on the build computer. In PowerShell, from this folder:

```powershell
npm install
npm start
```

On first launch, create the owner username and password. There is no universal or preset password. After signing in, open **Settings** to confirm the phone number, menu, delivery area and any applicable tax or delivery charge.

Build a per-user Windows installer:

```powershell
npm run build:win
```

The installer is written to `release/Polkatu-Handa-Manager-1.1.0-Setup.exe`. The build also generates `latest.yml` and a matching `.blockmap` for static-host update feeds. The build host needs internet access to download the npm packages and Electron packaging tools. Use `npm test` to run the database, permissions, billing, inventory, migration, backup and update-feed checks. Use `npm run build:dir` to produce an unpacked Windows app folder for local inspection.

## Included workflows

- **Orders:** dine-in, takeaway and delivery; saved customer details; kitchen notes; optional discounts; part or full payments; order status, balances, cancellation and refunds.
- **Menu:** add, edit, hide and show dishes. An order keeps the dish name and charged price used at the time of sale.
- **Customers:** searchable contact list, notes, archive and linked order history.
- **Kitchen queue:** kitchen staff can see current orders and move them through preparation.
- **Stock:** manually tracked items, units, reorder levels, adjustments and a stock movement log. Recipe quantities were not supplied, so sold meals do not automatically consume stock.
- **Reports:** date-filtered sales, money collected, balances, dish totals and payment methods; CSV export.
- **Receipts:** branded PDF save/print workflow, with optional email through an owner-configured SMTP service. A receipt email is reported as sent only when the provider accepts the recipient.
- **Staff:** owner, developer, manager, cashier and kitchen roles. The separate Developer role has full access; create a Developer sign-in under **Settings → Staff** and protect it like an owner account. Owners can adjust manager, cashier and kitchen permissions. Permissions are checked in the main process as well as in the interface.
- **Backups and updates:** daily local backups, manual backup/export/restore, and an optional generic HTTPS update feed.

## Where business data lives

The database and backups are outside the installation folder, under the Windows user-data directory:

```text
%APPDATA%\Polkatu Handa Manager\data\polkatu-handa.sqlite
%APPDATA%\Polkatu Handa Manager\backups\
```

Updates and reinstalls preserve those files. The app creates a daily SQLite backup when it starts and keeps backups for the configured number of days (30 by default). Restore checks SQLite integrity and that an owner account exists, makes a pre-restore backup, replaces the data and asks staff to sign in again. A backup restore does not merge records.

Automatic and exported `.sqlite` backups are **not encrypted**. Portable backups can contain customer details and sales history. Save them somewhere access-controlled. Email passwords are stored separately using Windows secure storage; they are not returned to the renderer or written into the source.

## Configure email receipts

An owner can enter the SMTP host, port, username, sender address and password under **Settings → Email**. The password is protected with Windows secure storage. Use the provider’s app password if it requires one, then select **Test connection**. Add a customer email to an order and choose **Email receipt** to send a PDF. Delivery attempts, recipient, provider result and time are recorded in the email log. This app does not verify ownership of customer email addresses.

## Configure in-app updates

The updater expects a public **HTTPS** folder without sign-in. For each version:

1. Increment `version` in `package.json`.
2. Run `npm install` if the lock file needs updating, then `npm run build:win`.
3. Copy the Windows setup `.exe`, its matching `.blockmap`, and `latest.yml` from `release/` to the same folder on the HTTPS host. Keep the previous releases as needed for rollback.
4. In the installed app, an owner opens **Settings → Data & updates**, enters that folder URL and saves it. The app checks on launch and when **Check for updates** is selected. An owner downloads the update and selects **Install and restart**.

The updater rejects plain HTTP and feed URLs with embedded credentials. Electron Updater validates release metadata and the package checksum before installing. The supplied build is **unsigned** unless a Windows code-signing certificate is provided to `electron-builder` through its signing environment variables. A signed release and signed update feed are recommended before distributing the installer broadly. Do not put a certificate or password in this repository.

To host on GitHub, publish all three output files from a versioned release and configure an HTTPS directory/feed compatible with the generic updater. Do not point this build at a private repository or an authenticated URL.

## Defaults and details to confirm

- Country **Sri Lanka**, currency **LKR / Rs.**, timezone **Asia/Colombo**.
- Restaurant name and contact are from the supplied social images: **Polkatu Handa Restaurant**, **072 330 3175** (shown there as WhatsApp), Anuradhapura.
- The starter menu has only **Daily Rice & Curry · Rs. 600**, based on the shared promotion. Confirm the current name and price before taking real orders.
- Free delivery is set for the **Anuradhapura town area**. The fee outside the free area defaults to **Rs. 0** because no other fee was supplied. Set the actual fee in Settings if needed.
- Tax defaults to **0%**. Confirm whether any tax should be charged and set the applicable rate.
- Opening hours, table numbers, staff names, recipe quantities, other menu prices, SMTP details, an update-host URL and signing credentials were not supplied. No staff password, customer records or additional menu items are preloaded.
- This build stores data on one computer. It does not sync across devices or provide cloud storage.

## Local development notes

The renderer has `nodeIntegration` disabled, context isolation and sandboxing enabled. All mutations use parameterized SQLite statements and backend role checks. Passwords use per-user salts with Node.js `scrypt`. Important changes are recorded in a local audit log. SQLite uses Electron’s built-in Node SQLite engine, WAL mode, foreign keys and schema migrations; the main database is backed up before future schema upgrades.

