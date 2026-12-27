# myreports (formerly Yogit)

Web app for home inspection ("בדק בית") reports. Single static HTML file (`index.html`), no build step, no dependencies. `sw.js` makes it work offline.

**Live site:** https://rotemshaer-hash.github.io/yogit/

Hosted via GitHub Pages (branch: `main`, folder: `/`). The repository must stay public for Pages to work.

## Project decisions (keep these)

- Users: mivnim301 is the manager; mivnim3xx and mivnim5xx are technicians (tabs "301" and "501"; "מעקב" shows everything). Passwords are stored only as PBKDF2 hashes (100,000 rounds, per-user salt) — in the D1 database, and for the three built-in users also in the code as a fallback when the server is unreachable. Never put a plain password in the repo.
- Tabs: "301" = apartments (mivnim3xx), "501" = common property (mivnim5xx), "מעקב" = everything. Only the manager opens a building ("בניין חדש" in tab 501).
- Buildings in "501": the building record (`bld:1`, owned by the manager) holds the client details, the template and the general defects ("כללי – כל הבניין"). Every floor and every space is a separate record (`bid` = building id, `ch` = repository chapter, `pk` 'f' floor / 'g' space, `pname`, `lv`). Floors are the chapter "לובאים קומתיים" and sit in one "קומות" folder. A 5xx technician sees and edits a floor or space only if its chapter is open to him in the defects repository (chapter visibility); the server enforces this too. 502 adds and duplicates floors, 503 adds and duplicates spaces (text only, no photos); copies share `lk`, and "שמירה והחלה על כל הקומות" updates the copies.
- No lost work in regular (3xx) reports either: the device sends the version it started from (`bs`) and the names of the details it changed (`ck`). If someone else saved in between, the server merges defect by defect; otherwise it simply replaces.
- Photos that failed to upload wait in `SY.pp` and are retried on every sync.
- When localStorage is full the data moves to IndexedDB ('myreports-data', flag `myreports_big`); the small script at the end of index.html reads it before starting the app.
- No lost work in buildings: each defect has `id` and `u` (last change). The server merges building/floor/space records defect by defect (`mergeRec` in worker.js); deleted defects are listed in `dI` so they do not come back. The building PDF puts everything together: general first, then from the roof down (roofs, stairs, floors from the top, development, parking).
- Technicians see only "דוחות": their own reports, create/edit, no delete, no repository/templates/settings/users. The manager can set a history limit (days) per technician.
- Server: `worker.js` (Cloudflare Worker + D1, binding `DB`) serves `/api/*`; everything else is static assets. The app works on the device first and syncs (reports, photos, shared repository/templates) when online; within one defect or one detail the last write wins. Videos stay on the device. Without a server (GitHub Pages, file://) the app runs in local mode.
- AI button (left of "ליקוי" in the defect window): the Worker calls the Claude API (`@anthropic-ai/sdk`, see `package.json`) and writes the defect text, the required fix and a cost estimate from the text, the location and up to 4 photos. The suggestion is shown first and goes into the defect only after "כן, להוסיף"; it then replaces a multi-answer choice. Needs the Worker secret `ANTHROPIC_API_KEY`; without it the button explains that AI is off. Daily limit per user.
- Email: "שליחה ללקוח" emails the PDF straight to the client through Resend when the Worker has the secret `RESEND_API_KEY` and the variable `MAIL_FROM` (optional `MAIL_REPLY_TO`). Otherwise it shares/downloads the PDF as before. Client videos are not attached to emails.
- Secrets live only in Cloudflare (Worker → Settings → Variables and Secrets), never in the repo.
- Colors: turquoise-sea palette. No purple.
- Navigation: a column on the right side of the screen on computers (with search and filters under it); on phones the navigation buttons sit in a bar at the top.
- Templates: content mirrors the reference system; the engineer's real name and license numbers are replaced with placeholders ("ישראל ישראלי", 000000). Logo and signature images are uploaded inside the app, never committed.
- **Never pull data from Dropbox.**
- Data lives in the browser on each device: report data in localStorage, photos in IndexedDB. Backup/restore is a JSON file ("הגדרות" page, "גיבוי הנתונים").
- Report actions (ביקור חוזר, תצוגה, הפקה, שליחה, שכפול) are in the report's "הגדרות" menu. Field colors in the generated report are set per template on the "הגדרות" page.
- Defect list inside a report shows only location, item name and photos, each defect in its own low frame, in three columns also on phones: location (right), item name, photos (left). An internal note shows in red before the location (in the app list only, never in the client report). The declaration is edited inside "חלקי הדוח מהתבנית". "הוספת ליקוי" stays fixed at the top while scrolling a report; on phones the tab bar scrolls away there. Cancel in the defect form discards without asking. Visit date defaults to today (new report, copy, return visit). Copying a report opens its details form. Copying a 3xx report also attaches the current multi-answer options from the repository to matching items; the old text stays until an answer is chosen, and the source report is not changed.
- Defect window: full screen. "ביטול" and "מחיקה" are in the top bar; the bottom has only "שמירת ליקוי". "הערה פנימית" (internal note) is never printed. Field order, field titles and extra photo boxes are per defect and carry into the generated report. "תיקונים נדרשים" holds several answers; the technician picks one or "no answer". Status buttons (טופל…) appear only in follow-up reports. Formatting opens only when text is selected.
- Camera ("צלם"): a tap anywhere on the camera picture takes a photo and adds it at once. No shutter button; "סיום" closes.
- "הדבק תמונה" reads the clipboard; when the browser blocks it or finds no image, a paste box opens (long press → paste, or Ctrl+V). Ctrl+V of an image also works in an open defect window.
- Phone keyboard open: every dialog shrinks to the free part of the screen (visualViewport), so its bottom buttons (save, skip, end scan) stay above the keyboard.
- Photos: tapping a photo in the defect window opens a full-screen editor (circle, arrow, line, freehand, text, rotate 90°, 6 colors, undo). Saving replaces the photo.
- Videos: stored on the device in a separate IndexedDB ('myreports-videos'), marked office-only or for the client. Client videos are shared together with the PDF where the phone allows it. Videos are not part of the JSON backup.
- PDF: "שליחה ללקוח" builds the PDF in the browser with `vendor/html2canvas.min.js` (1.4.1) and `vendor/jspdf.umd.min.js` (2.5.2), loaded only when used. Licenses are in `vendor/`.
- Hosting: Cloudflare (Workers static assets). `wrangler.jsonc` copies only index.html, sw.js and vendor/ into dist/ and uploads only that. A new site file must be added to the copy command there.
- Cloudflare updates itself from GitHub (branch main). The Cloudflare GitHub app must have access to this repository (GitHub → Settings → Applications → Cloudflare Workers and Pages → Repository access).
- To turn on the server later: copy `wrangler.server.jsonc` over `wrangler.jsonc` and push.
- Keys for the AI button and client email: the manager enters them in the app (Settings → חיבורים). Each customer opens their own accounts and pays directly: AI at platform.claude.com, email at resend.com (with the company's own verified domain). The keys are stored only on the server (D1 table conf), are checked before saving (AI), and are never sent back to any device; the screen shows only the last 4 characters. Cloudflare secrets ANTHROPIC_API_KEY / RESEND_API_KEY / MAIL_FROM still work as a fallback.
- Training: `training/tech.mp4` and `training/manager.mp4` are screen recordings of the in-app tour with Hebrew captions (no voice; the in-app tour speaks with the device's Hebrew voice). Settings has a card with links and a share button. The service worker does not cache them.
- The manager can change their own password in the users screen (the old password is required; other devices are signed out).
