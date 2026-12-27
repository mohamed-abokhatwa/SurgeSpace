// The line that stands on every page of a report made with an academic licence: on the screen above the report, on paper
// in the lower margin of each page, in the Word file in its footer.
import { ACADEMIC_NOTE } from '../license/core';
import { getLicence } from '../license/licence';
const AR = 'رخصة أكاديمية، ليست للاستخدام التجاري';
export const academicNote = (ar: boolean) => (ar ? AR : ACADEMIC_NOTE);
export function markAcademic(html: string): string {
  if (/class="acad"/.test(html)) return html;
  const ar = /<html[^>]*lang="ar"/.test(html), note = academicNote(ar);
  // Chrome, Edge and the Windows program put it in the lower margin through the page box. The web view of the Mac and Safari do
  // not know page boxes and print a fixed element once, so there it lies faintly behind the text, close enough together that no
  // page is without it. Firefox repeats a fixed element on every page.
  const tile = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="430"><text x="350" y="215" transform="rotate(-24 350 215)" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#b45309" fill-opacity=".13">${note}</text></svg>`)}`;
  const css = `<style>@page{margin-bottom:18mm;@bottom-center{content:"${note}";font:600 8.5pt Inter,"IBM Plex Sans Arabic","Segoe UI",Arial,sans-serif;color:#b45309}}
.acad{font:600 10pt/1.4 Inter,"IBM Plex Sans Arabic","Segoe UI",Arial,sans-serif;color:#b45309;border:1px solid #e7b98a;background:#fff8f0;border-radius:6px;padding:6px 12px;margin:0 0 14px;text-align:center}
@media print{.acad{display:none}
@supports (font:-apple-system-body){
body{background:url("${tile}") repeat-y center top/100% auto!important;-webkit-print-color-adjust:exact}}
@supports (-moz-appearance:none){.acad{display:block;position:fixed;bottom:0;left:0;right:0;border:0;background:none;font-size:8.5pt;margin:0;padding:0}}}</style>`;
  return html.replace('</head>', () => `${css}</head>`).replace(/<body[^>]*>/, (b) => `${b}<div class="acad">${note}</div>`);
}
/** A report as the licence of this computer lets it out. */
export const marked = (html: string) => (getLicence().plan === 'academic' ? markAcademic(html) : html);
