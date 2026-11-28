# ספין זוגי · Couple Spin

משחק משימות ושאלות לזוגות — גלגל ספין, קובייה, בוט שופט, ומצב 18+.

## הרצה מקומית

```bash
npm ci
npm run dev
```

## בדיקות

```bash
npm test
npm run test:system
```

### חשבונות בדיקה וניהול Firebase

לפני `npm run ensure:test-users`, טענו מכספת הפרויקט את `TEST_HOST_PASSWORD` ואת `TEST_PARTNER_PASSWORD` לסביבת התהליך. הסקריפט בודק כניסה לחשבונות קיימים בשם `test_host` ו־`test_partner`. כש־`FIREBASE_AUTH_EMULATOR_HOST` מפנה לאמולטור המקומי הוא גם יכול ליצור בו חשבונות חסרים. `npm run check:email-auth` בודק יצירה, כניסה ומחיקה באותו אמולטור. הקובץ המקומי `test-users.local.json` מכיל פרטי חשבון ללא סיסמאות. בדיקת הכללים `scripts/verify-rules-v28.mjs` משתמשת באותו `TEST_PARTNER_PASSWORD`.

לפקודות `ensure:sole-admin`, `seed:admin` ו־`set:admin-password` טענו את `ADMIN_PASSWORD` מכספת הפרויקט לסביבת התהליך והריצו את הפקודה ללא ארגומנטים. כלי עדכון הסיסמה דורש גם התקנה של `firebase-admin` וקובץ הרשאות שאליו מצביע `GOOGLE_APPLICATION_CREDENTIALS`.

להכנת ייצוא מקומי הריצו `node scripts/export-code-txt.mjs` לאחר שבחרתם את שינויי המקור עם `git add`. הייצוא קורא את גרסת הקבצים שב־Git index וכותב ל־`code.txt`, שקובץ ההתעלמות של Git מחריג. גם `GITHUB_PUSH.bat` שומר רק שינויים שכבר בחרתם להוסיף.

## פריסה ל-Vercel

1. חברו את הריפו ל-Vercel (או `npx vercel`).
2. הגדירו משתני סביבה:
   - `SITE_PASSWORD` — סיסמת הכניסה (רק בשרת)
   - `VITE_SITE_GATE=true` — מפעיל את שער הכניסה ב-build
   - `VITE_BASE_PATH=/`
3. Deploy.

האימות רץ ב-`/api/verify` ו-`/api/session` (HMAC session, rate limit). הסיסמה **לא** נמצאת ב-JavaScript של הדפדפן.

## תוכן מותאם

בהגדרות → "תוכן מותאם אישית" — הוספת שאלות/משימות לקטגוריות (נשמר במכשיר).

## תמונות המשחק

תשעת האיורים ותמונת הרקע נשמרים ב־Cloudinary בחשבון `ipb43mz0`, כמו האתרים של זוהר וטבי, בתיקייה נפרדת `double-game`. הכתובות והמידות נמצאות ב־`src/data/hosted-images.json`. ההצגה משתמשת ב־WebP באיכות 82, בגודל 480 או 960 פיקסלים לאיורים וב־1600 לרקע. הפורמט והאיכות קבועים כדי שמטמון האפליקציה לא יהיה תלוי בכותרות Accept ו־User-Agent. הכתובות כוללות גרסה, וכל גרסאות התצוגה נשמרות גם במטמון של האפליקציה לשימוש ללא חיבור אחרי טעינה ראשונה.

`npm run check:images` בודק את המקור, שלמות הקבצים, גרסאות התצוגה, הרשאות הטעינה והגדרות האתר. קבצי התמונות המקומיים נשארים כגיבוי; התמונות המוצגות מגיעות מ־Cloudinary ואינן נכללות בחבילת האתר. לכרטיסיות עם תמונות יש רקע, מסגרת ופינות משותפים לכרטיס השאלה, עם התאמה למצב בהיר ולמגירת השאלה בנייד.

## מבנה

- `src/` — React app
- `api/` — Vercel serverless auth
- `worker/` — Cloudflare Worker (אופציונלי)
- `scripts/` — בדיקות ובנייה

### Account approval and legacy session storage

Accounts must have an explicit administrator approval. Older profiles without an approval appear in the existing pending queue. Review them individually before releasing the updated Firestore rules. Deploy the reviewed rules to the shared Firebase project separately from the web deployment.

### Firebase registration rollout

The registration switch in the admin screen gates the server endpoint `POST /api/accounts`. Public signups require an open registration setting and enter the approval queue. The administrator can provision accounts while registration is closed. Existing users sign in directly through Firebase.

The Vercel production environment uses `FIREBASE_WIF_PROVIDER` (the Google provider resource name starting with `projects/`) and `FIREBASE_WIF_SERVICE_ACCOUNT` (the service account email). Set the provider to the Vercel team issuer and restrict both the subject condition and the service account impersonation grant to the exact team, project, and production environment. The service account needs Firestore data access and the Firebase Auth user get, create, and delete permissions. Vercel supplies short-lived credentials. Local tools and emulators use Google Application Default Credentials. Static frontends on a separate host can set `VITE_GAME_API_ORIGIN` to the trusted API origin at build time. [Vercel configuration for Google Cloud](https://vercel.com/docs/oidc/gcp)

For a read-only production check, call `GET /api/room-retention?dryRun=1` with the scheduler credential. This checks the Firestore connection and reports counts without changing documents.

Set `NODE_OPTIONS=--experimental-require-module` in Vercel Preview and Production so Firebase Admin's CommonJS token verifier can load its ES module dependency on Node 24. [Vercel Node.js settings](https://vercel.com/docs/functions/runtimes/node-js/advanced-node-configuration)

Deploy the Firestore rules and the web app with its account endpoint before turning off direct signup. Check both public signup and administrator provisioning on a staging project. In the target Firebase project's Authentication settings, under **User actions**, disable end-user account creation. This setting applies to all clients of the project. Other apps using the project must support server-managed registration before the change. With a credential that can read the project's Auth configuration, set `FIREBASE_PROJECT_ID` and run `node scripts/check-registration-provider.mjs` to verify the provider setting. Direct Firebase signup can still create Auth identities until this setting is disabled. [Firebase account creation settings](https://firebase.google.com/docs/auth/users#user_self-service)

The active game signs in through Firebase. The optional shared-password API on Vercel and Cloudflare requires `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` on each production adapter. Point both at the same store when they accept the same tokens. If the store is unavailable, the legacy API returns HTTP 503. The room API checks persistent Firestore counters per account and per network before it resolves an invite. A counter failure returns HTTP 503.

The daily Vercel Cron calls `/api/room-retention` with a server-only `CRON_SECRET` of at least 16 characters. Store this value in the project vault before setting it on Vercel. The job uses the room API's Google service identity and built-in Firestore indexes. It deletes expired room data in bounded batches and resumes scans for orphaned events from older versions. Member access ends at room expiry or removal, independently of cleanup. Inspect a bounded pass with `node scripts/sweep-room-retention.mjs --project=<project-id>`. Its `more` flags indicate where another pass can find additional work.
