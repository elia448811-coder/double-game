# AGENTS.md — Double Game | שרת החדרים והמשחק (`double-game`)

הנחיות קבועות לסוכני ענן (Antigravity Remote Agents) ולעבודה מקומית עבור **אליה נאמן**.

## 1. תקשורת וכללי ברזל
- **שפה וסגנון:** עברית טבעית, פשוטה, קצרה וישירה. הפרד בין **ממצא שאומת עכשיו**, **מידע היסטורי** ו**המלצה**.
- **תצוגה מקדימה בעיצוב:** בכל שינוי עיצוב או UI, הצג קודם תצוגה מקדימה לאישור אליה לפני שינוי בייצור.
- **אבטחה וסודות:** אין להדפיס או לשמור מפתחות API/סודות בקוד או בצ'אט. השירותים **Cloudflare**, **Sentry** ו־**Stripe** אינם בשימוש (אין לבקש מפתחות עבורם; ה־Cloudflare Worker הישן אינו בשימוש בייצור).

## 2. ארכיטקטורה ותלויות משותפות עם `couple-spin`
- **תפקיד המערכת:** משחק זוגי (React + Vite) ו**שרת החדרים המשותף** שמשרת הן את `double-game` והן את הלקוח המקביל `couple-spin` (`https://couple-spin-dd845.web.app`).
- **שרת החדרים ו־API ב־Vercel:** `api/accounts.js`, `api/session.js`, `api/join-guard.js`, `api/rooms.js`, `api/room-retention.js`, `api/verify.js`, `api/logout.js`, `api/health.js`.
  - בשינויי API של חדרים או אימות, ודא תמיד תאימות גם מול הלקוח ב־`elia448811-coder/couple-spin`.
- **צד לקוח:** `src/app/App.tsx`, `src/screens/`, `src/data/`, `src/lib/firebase.ts`.

## 3. יעדי ענן ופריסה
- **GitHub:** מאגר `elia448811-coder/double-game`, ענף ייצור `main`.
- **Vercel:** צוות `elia448811-coders-projects` (`team_YRFHKCccR8971mxwT6TKBSY6`), פרויקט `double-game` (`prj_6vOtOIfm9sa0vj7FW2JPP16aYzGT`), דומיין חי `https://double-game-black.vercel.app`.
- **Firebase:** פרויקט משותף `double-game-dd845` (Firestore + Auth + אתרי Hosting ‏`double-game-dd845` ו־`couple-spin-dd845`).

## 4. נוהל תיקון ובדיקה בענן (כשהמחשב של אליה מכובה)
1. הרץ בדיקות ושערי איכות לפני כל דחיפה:
   ```bash
   npm run lint
   npm test
   npm run build
   node scripts/check-bundle-budget.mjs
   ```
2. דחוף לענף משימה + PR או ל־`main` בתיקון חי מאושר, אמת ש־`CI` ו־`Deploy` ב־GitHub Actions עברו בהצלחה ושפריסת Vercel ב־`https://double-game-black.vercel.app` הגיעה למצב `READY` ו־`/api/health` מגיב תקין.
