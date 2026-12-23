/**
 * One value, as the text written into a Google Sheet cell.
 *
 * Rows are written with valueInputOption=USER_ENTERED, so Sheets reads a leading "=" as a FORMULA.
 * Public forms feed these cells (an event sign-up, the join site, Pitch Lab), so a visitor could type
 * =IMPORTXML(...) or =IMAGE(...) and have it run when a partner opens the sheet (OWASP A03, "CSV/
 * formula injection"). A cell that would start a formula (= + - @, tab, carriage return) gets a
 * leading apostrophe, which Sheets reads as "this is text" and does not show.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

export function serializeCell(value: unknown): string {
  if (value === undefined || value === null) return '';
  let text: string;
  if (Array.isArray(value)) text = value.join(', ');
  else if (typeof value === 'object') text = JSON.stringify(value);
  else text = String(value);
  return FORMULA_START.test(text) ? `'${text}` : text;
}
