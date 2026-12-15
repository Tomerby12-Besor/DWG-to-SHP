# ממיר DWG ל-Shapefile

כלי דפדפן של רשות ניקוז ונחלים שקמה בשור להמרת קובצי DWG/DXF לקובצי Shapefile.
הקובץ לא נשלח לשום שרת: הקריאה וההמרה רצות בדפדפן.

- תצוגה על מפת רקע (Esri / CARTO / OSM, תצ"א Esri) לבדיקת מיקום
- בחירת שכבות CAD, פירוק בלוקים, ייצוא קווים / פוליגונים / נקודות / טקסטים
- קובץ PRJ: רשת ישראל החדשה (ITM), רשת ישראל הישנה, WGS84
- שדות ב-UTF-8 עם קובץ CPG

## רישיון וזכויות יוצרים

© רשות ניקוז ונחלים שקמה בשור, 2026.

הכלי מופץ ברישיון GNU General Public License גרסה 3 (GPL-3.0). הטקסט המלא בקובץ [LICENSE](LICENSE).

קריאת DWG מבוססת על [LibreDWG](https://www.gnu.org/software/libredwg/) דרך הספרייה [libredwg-web](https://github.com/mlightcad/libredwg-web), גרסה 0.9.11, ברישיון GPL-3.0. הקבצים `dist/libredwg-web.js` ו-`wasm/` הם קבצי ההפצה של הספרייה ללא שינוי, וקוד המקור שלהם זמין בקישור.

מפות הרקע: © Esri, © OpenStreetMap contributors, © CARTO.
