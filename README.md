# myreports (formerly Yogit)

Web app for home inspection ("בדק בית") reports. Single static HTML file (`index.html`), no build step, no dependencies. `sw.js` makes it work offline.

**Live site:** https://rotemshaer-hash.github.io/yogit/

Hosted via GitHub Pages (branch: `main`, folder: `/`). The repository must stay public for Pages to work.

## Project decisions (keep these)

- Login: a single real user; only a hash of the password is stored in the code.
- Colors: turquoise-sea palette. No purple.
- Navigation: a column on the right side of the screen on computers (with search and filters under it); on phones the navigation buttons sit in a bar at the top.
- Templates: content mirrors the reference system; the engineer's real name and license numbers are replaced with placeholders ("ישראל ישראלי", 000000). Logo and signature images are uploaded inside the app, never committed.
- **Never pull data from Dropbox.**
- Data lives in the browser on each device: report data in localStorage, photos in IndexedDB. Backup/restore is a JSON file ("הגדרות" page, "גיבוי הנתונים").
- Report actions (ביקור חוזר, תצוגה, הפקה, שליחה, שכפול) are in the report's "הגדרות" menu. Field colors in the generated report are set per template on the "הגדרות" page.
- Defect window: full screen. "הערה פנימית" (internal note) is never printed. Field order, field titles and extra photo boxes are per defect and carry into the generated report. "תיקונים נדרשים" holds several answers; the technician picks one or "no answer". Status buttons (טופל…) appear only in follow-up reports. Formatting opens only when text is selected.
- Photos: tapping a photo in the defect window opens a full-screen editor (circle, arrow, line, freehand, text, rotate 90°, 6 colors, undo). Saving replaces the photo.
- Videos: stored on the device in a separate IndexedDB ('myreports-videos'), marked office-only or for the client. Client videos are shared together with the PDF where the phone allows it. Videos are not part of the JSON backup.
- PDF: "שליחה ללקוח" builds the PDF in the browser with `vendor/html2canvas.min.js` (1.4.1) and `vendor/jspdf.umd.min.js` (2.5.2), loaded only when used. Licenses are in `vendor/`.
- Hosting: Cloudflare (Workers static assets). `wrangler.jsonc` copies only index.html, sw.js and vendor/ into dist/ and uploads only that. A new site file must be added to the copy command there.
