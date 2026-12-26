---
name: cloud-remote-hotfix
description: נוהל תיקון, בדיקה ופריסה מרחוק בענן עבור Double Game ושרת החדרים המשותף בזמן שהמחשב המקומי של אליה מכובה.
---
# נוהל תיקון מרחוק בענן — `double-game`

1. **סנכרון והתקנה:**
   - `git fetch origin && git status -sb`
   - `npm ci`
2. **תלות קריטית:**
   - שרת החדרים ב־`api/` משרת גם את `couple-spin` (`https://couple-spin-dd845.web.app`) מול פרויקט Firebase ‏`double-game-dd845`. אל תשבור תאימות לאחור של חוזה החדרים.
3. **אימות חובה לפני דחיפה:**
   ```bash
   npm run lint
   npm test
   npm run build
   node scripts/check-bundle-budget.mjs
   ```
4. **דחיפה ואימות פריסת Vercel:**
   - דחוף לענף משימה + PR או ל־`main` בתיקון חי מאושר.
   - אמת ש־`CI` ב־GitHub Actions עבר בירוק ושפריסת Vercel בפרויקט `double-game` הגיעה למצב `READY` בכתובת `https://double-game-black.vercel.app`.
