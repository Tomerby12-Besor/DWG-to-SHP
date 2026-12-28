# ממיר DWG ל-Shapefile ובחזרה

כלי דפדפן של רשות ניקוז ונחלים שקמה בשור להמרת קובצי DWG/DXF לקובצי Shapefile, ולהמרת Shapefile לשרטוט DWG/DXF.
הקובץ לא נשלח לשום שרת: הקריאה וההמרה רצות בדפדפן.

## DWG ל-SHP

- תצוגה על מפת רקע (Esri / CARTO / OSM, תצ"א Esri) לבדיקת מיקום
- בחירת שכבות CAD, פירוק בלוקים, ייצוא קווים / פוליגונים / נקודות / טקסטים
- קובץ PRJ: רשת ישראל החדשה (ITM), רשת ישראל הישנה, WGS84
- שדות ב-UTF-8 עם קובץ CPG

## SHP ל-DWG

- קלט: ZIP או קובצי shp/dbf/prj/cpg, כמה שכבות יחד, כולל Z ו-Multipoint
- הסבה לרשת ישראל החדשה, הישנה או WGS84 לפי קובץ ה-PRJ
- שכבות CAD לפי קובץ או לפי שדה, תוויות משדה, גובה מהגאומטריה או משדה, מילוי לפוליגונים
- פלט: DWG 2018 / 2013 / 2010 או DXF
- קובצי SHP שיצאו מהכלי חוזרים עם השכבות, הצבעים, הגבהים והטקסטים המקוריים
- טבלת התכונות עצמה לא עוברת לשרטוט, מלבד השדות שנבחרו

## רישיון וזכויות יוצרים

© רשות ניקוז ונחלים שקמה בשור, 2026.

הכלי מופץ ברישיון GNU General Public License גרסה 3 (GPL-3.0). הטקסט המלא בקובץ [LICENSE](LICENSE).

קריאת DWG מבוססת על [LibreDWG](https://www.gnu.org/software/libredwg/) דרך הספרייה [libredwg-web](https://github.com/mlightcad/libredwg-web), גרסה 0.9.11, ברישיון GPL-3.0. הקבצים `dist/libredwg-web.js` ו-`wasm/` הם קבצי ההפצה של הספרייה ללא שינוי, וקוד המקור שלהם זמין בקישור.

כתיבת DWG מבוססת על [acad-ts](https://github.com/node-projects/acad-ts), גרסה 3.11.0, ברישיון MIT (`dist/acad-ts.LICENSE`). הקובץ `dist/acad-ts.js` הוא תת-קבוצה של הספרייה עם שני תיקוני ביצועים, ונבנה עם `tools/build-acad-ts.mjs`.

מפות הרקע: © Esri, © OpenStreetMap contributors, © CARTO.
