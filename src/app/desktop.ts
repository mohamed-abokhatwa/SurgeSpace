// What the desktop app does with files and paper: the system's own Save and Open windows, a project that is saved
// again to the same file, and the report printed or saved as PDF. A web view on the Mac refuses ordinary downloads
// and cannot print a page inside a page, so these go through the shell (src-tauri/src/lib.rs).
export const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const isMac = () => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);
const invoke = async <T,>(cmd: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>) => (await import('@tauri-apps/api/core')).invoke<T>(cmd, args, headers ? { headers } : undefined);

export interface OpenedFile { path: string; name: string; text: string }
export type FileData = string | Uint8Array | Blob;
const bytesOf = async (d: FileData) => (typeof d === 'string' ? new TextEncoder().encode(d) : d instanceof Blob ? new Uint8Array(await d.arrayBuffer()) : d);

/** Saves a file: to `path` when it is one the user chose before, else through the Save window. Null when he cancels. */
export const saveFile = async (name: string, data: FileData, path?: string): Promise<string | null> =>
  invoke<string | null>('save_file', await bytesOf(data), { 'x-name': encodeURIComponent(name), ...(path ? { 'x-path': encodeURIComponent(path) } : {}) });
export const openProjectFile = () => invoke<OpenedFile | null>('open_project');
/** Projects opened from Finder or Explorer since the last time this was asked. */
export const openedFiles = () => invoke<OpenedFile[]>('opened_files');
export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The report as the page to print: the app itself is left out on paper (index.css, .print-host). */
export function hostReport(html: string) {
  document.querySelector('.print-host')?.remove();
  const doc = new DOMParser().parseFromString(html, 'text/html'), host = document.createElement('div');
  host.className = 'print-host'; host.dir = doc.documentElement.dir || 'ltr'; host.lang = doc.documentElement.lang || 'en';
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/@page[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(/(^|[\s,}])body(?=\s*[{,])/g, '$1.print-body');
  const root = host.attachShadow({ mode: 'open' }), st = document.createElement('style'), body = document.createElement('div');
  st.textContent = css; body.className = 'print-body'; body.append(...doc.body.childNodes); root.append(st, body);
  document.body.append(host); document.documentElement.classList.add('has-print');
}
export const clearPrint = () => { document.querySelector('.print-host')?.remove(); document.documentElement.classList.remove('has-print'); };

/** True when the report can be saved as a PDF file directly. */
export const canPdf = () => isDesktop() && isMac();
/** Saves the report as a PDF; the path, or null when cancelled. */
export async function savePdf(name: string, html: string): Promise<string | null> {
  hostReport(html);
  try { return await invoke<string | null>('save_pdf', { name }); } finally { clearPrint(); }
}
/** Prints the report in the frame, or on the Mac app the same report through the system's print window. */
export async function printReport(html: string, frame: HTMLIFrameElement | null) {
  if (canPdf()) { hostReport(html); await invoke('print_page'); return; }
  frame?.contentWindow?.print();
}
