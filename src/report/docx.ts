// The report as a true Word document (.docx): headings for the navigation pane, real tables with a repeating head,
// charts as sharp pictures, page numbers, A4, and right to left for Arabic. Reads the report's own HTML, so both the
// detailed report and the Autopilot study come out the same as on the screen. No dependency.
import { zipStore } from '../app/xlsx';

const enc = new TextEncoder(), W = 10700; // text width in twentieths of a point (A4 less the margins)
const X = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
interface Run { b?: boolean; i?: boolean; color?: string; size?: number; sub?: 'subscript' | 'superscript' }
interface Pic { id: number; data: Uint8Array; w: number; h: number }
interface Ctx { rtl: boolean; pics: Pic[]; pic: (svg: Element) => Pic | undefined }
const COLOR: Record<string, string> = { pass: '15803D', fail: 'B91C1C', warn: 'B45309', info: '0E7490', muted: '5B6880' };

const rPr = (r: Run, c: Ctx) => `<w:rPr>${r.b ? '<w:b/><w:bCs/>' : ''}${r.i ? '<w:i/><w:iCs/>' : ''}${r.color ? `<w:color w:val="${r.color}"/>` : ''}${r.size ? `<w:sz w:val="${r.size}"/><w:szCs w:val="${r.size}"/>` : ''}${r.sub ? `<w:vertAlign w:val="${r.sub}"/>` : ''}${c.rtl ? '<w:rtl/>' : ''}</w:rPr>`;
const picXml = (p: Pic, widthTw: number) => {
  const cx = Math.round(widthTw * 635), cy = Math.round((cx * p.h) / p.w);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${p.id}" name="Chart ${p.id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${p.id}" name="chart${p.id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="img${p.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
};
const BLOCK = /^(P|DIV|SECTION|TABLE|UL|OL|H[1-6]|FIGURE|FIGCAPTION|BLOCKQUOTE|SVG)$/i;
const styled = (el: Element, r: Run): Run => {
  const t = el.tagName.toUpperCase(), n = { ...r }, cls = [...el.classList];
  if (t === 'B' || t === 'STRONG' || t === 'TH') n.b = true;
  if (t === 'I' || t === 'EM') n.i = true;
  if (t === 'SUB') n.sub = 'subscript'; if (t === 'SUP') n.sub = 'superscript';
  for (const k of cls) if (COLOR[k]) { n.color = COLOR[k]; if (k !== 'muted' && t === 'SPAN') n.b = true; }
  return n;
};
function runs(node: Node, r: Run, c: Ctx, width: number): string {
  if (node.nodeType === 3) { const s = (node.nodeValue ?? '').replace(/\s+/g, ' '); return s ? `<w:r>${rPr(r, c)}<w:t xml:space="preserve">${X(s)}</w:t></w:r>` : ''; }
  if (node.nodeType !== 1) return '';
  const el = node as Element, t = el.tagName.toUpperCase();
  if (t === 'BR') return '<w:r><w:br/></w:r>';
  if (t === 'STYLE' || t === 'SCRIPT') return '';
  if (t === 'SVG') { const p = c.pic(el); return p ? picXml(p, Math.min(width, p.w * 15)) : ''; }
  return [...el.childNodes].map((n) => runs(n, styled(el, r), c, width)).join('');
}
// the order of what stands in a paragraph's properties is fixed by the format: style, page break, shading, bidi, spacing
const P = (inner: string, c: Ctx, o: { style?: string; page?: boolean; num?: boolean; shade?: string; edge?: string; after?: number } = {}) =>
  `<w:p><w:pPr>${o.style ? `<w:pStyle w:val="${o.style}"/>` : ''}${o.page ? '<w:pageBreakBefore/>' : ''}${o.num ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}${o.edge ? `<w:pBdr><w:${c.rtl ? 'right' : 'left'} w:val="single" w:sz="24" w:space="6" w:color="${o.edge}"/></w:pBdr>` : ''}${o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>` : ''}${c.rtl ? '<w:bidi/>' : ''}${o.after !== undefined ? `<w:spacing w:before="0" w:after="${o.after}"/>` : ''}</w:pPr>${inner}</w:p>`;

function table(t: Element, c: Ctx, width: number): string {
  const rows = [...t.querySelectorAll('tr')].filter((r) => r.closest('table') === t); if (!rows.length) return '';
  const n = Math.max(...rows.map((r) => r.children.length)), len = Array.from({ length: n }, () => 3), meta = t.classList.contains('meta'), kv = t.classList.contains('kv') || meta;
  for (const r of rows.slice(0, 400)) [...r.children].forEach((d, i) => { const s = (d.textContent ?? '').trim(), word = Math.max(0, ...s.split(/\s+/).map((x) => x.length)); len[i] = Math.max(len[i], Math.min(34, Math.max(word, s.length * 0.7))); });
  const sum = len.reduce((a, b) => a + b, 0), cols = kv && n === 2 ? [width * 0.28, width * 0.72] : len.map((x) => (x / sum) * width);
  const size = n > 9 ? 13 : n > 6 ? 15 : meta ? 20 : 17;
  const line = (k: string, col: string) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="${col}"/>`;
  return `<w:tbl><w:tblPr>${c.rtl ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${Math.round(width)}" w:type="dxa"/><w:tblBorders>${line('top', 'CCD5E1')}${line('bottom', 'CCD5E1')}${line('insideH', 'E3E9F1')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${cols.map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`).join('')}</w:tblGrid>${rows.map((r) => {
    const head = r.parentElement?.tagName.toUpperCase() === 'THEAD', cells = [...r.children];
    return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${cells.map((d, i) => {
      const span = Math.max(1, Number(d.getAttribute('colspan') ?? 1)), run: Run = { size, ...(head || (kv && i === 0 && !meta) ? { b: true } : {}), ...(kv && i === 0 ? { color: '5B6880' } : {}) };
      return `<w:tc><w:tcPr><w:tcW w:w="${Math.round(cols.slice(i, i + span).reduce((a, b) => a + b, 0))}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${head ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F7"/>' : ''}</w:tcPr>${P(runs(d, run, c, cols[i] - 160), c, { after: 20 })}</w:tc>`;
    }).join('')}</w:tr>`;
  }).join('')}</w:tbl>${P('', c, { after: 60 })}`;
}
/** Boxes side by side: the four figures of the summary, two charts in a row. */
function grid(cells: string[], per: number, c: Ctx, width: number, boxed: boolean): string {
  const w = Math.round(width / per), out: string[] = [], b = boxed ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="DBE2EC"/>`).join('') : '';
  for (let i = 0; i < cells.length; i += per) out.push(`<w:tr><w:trPr><w:cantSplit/></w:trPr>${Array.from({ length: per }, (_, k) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${cells[i + k] ?? P('', c)}</w:tc>`).join('')}</w:tr>`);
  return `<w:tbl><w:tblPr>${c.rtl ? '<w:bidiVisual/>' : ''}<w:tblW w:w="${width}" w:type="dxa"/>${b ? `<w:tblBorders>${b}</w:tblBorders>` : ''}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(per)}</w:tblGrid>${out.join('')}</w:tbl>${P('', c, { after: 60 })}`;
}
function blocks(el: Element, c: Ctx, width: number, box: { shade?: string; edge?: string } = {}): string {
  const out: string[] = []; let line = '';
  const flush = () => { if (line.replace(/<[^>]+>/g, '').trim() || line.includes('<w:drawing')) out.push(P(line, c, box)); line = ''; };
  for (const n of el.childNodes) {
    if (n.nodeType !== 1 || !BLOCK.test((n as Element).tagName)) { line += runs(n, styled(el, {}), c, width); continue; }
    flush();
    const e = n as Element, t = e.tagName.toUpperCase(), cls = e.classList, inner = (r: Run = {}) => runs(e, r, c, width), page = cls.contains('page');
    if (t === 'H1') out.push(P(inner(), c, { style: 'Title' }));
    else if (/^H[2-6]$/.test(t)) out.push(P(inner(), c, { style: t === 'H2' ? 'Heading1' : 'Heading2', page }));
    else if (t === 'P') { if (e.textContent?.trim()) out.push(P(inner(), c, box)); }
    else if (t === 'FIGCAPTION') out.push(P(runs(e, { size: 17, color: '5B6880' }, c, width), c));
    else if (t === 'TABLE') out.push(table(e, c, width));
    else if (t === 'SVG') out.push(P(runs(e, {}, c, width), c));
    else if (t === 'UL' || t === 'OL') out.push(...[...e.children].map((li) => P(runs(li, {}, c, width), c, { num: true })));
    else if (t === 'BLOCKQUOTE') out.push(...(e.textContent ?? '').split('\n').filter((s) => s.trim()).map((s) => P(`<w:r>${rPr({}, c)}<w:t xml:space="preserve">${X(s)}</w:t></w:r>`, c, { shade: 'F5F7FA', edge: 'CCD5E1' })));
    else if (cls.contains('tiles')) out.push(grid([...e.children].map((d) => [...d.children].map((q) => P(runs(q, q.tagName === 'B' ? { size: 30, b: true, ...(d.classList.contains('bad') ? { color: 'B91C1C' } : {}) } : { size: 16, color: '5B6880' }, c, width / 4), c, { after: 20 })).join('')), 4, c, width, true));
    else if (cls.contains('charts2')) out.push(grid([...e.children].map((d) => blocks(d, c, width / 2 - 200) || P('', c)), 2, c, width, false));
    else if (cls.contains('verdict') || cls.contains('reco')) out.push(blocks(e, c, width, cls.contains('bad') ? { shade: 'FDF1F1', edge: 'B91C1C' } : { shade: 'EEFAF2', edge: '15803D' }), P('', c, { after: 40 }));
    else if (cls.contains('stamp')) out.push(P(runs(e, { b: true, color: 'B45309' }, c, width), c, { edge: 'B45309' }));
    else if (cls.contains('brand')) out.push(P(runs(e, { b: true, size: 22 }, { ...c, pic: () => undefined }, width), c, { after: 1800 }));
    else if (cls.contains('title') || cls.contains('cover')) out.push(blocks(e, c, width), '<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    else if (cls.contains('noprint') || cls.contains('foot') || cls.contains('acad')) continue;
    else { if (page || cls.contains('appendix')) out.push(P('', c, { page: true, after: 0 })); out.push(blocks(e, c, width, box)); }
  }
  flush();
  return out.join('');
}

const picture = async (svg: Element, id: number): Promise<Pic | null> => {
  const vb = (svg.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), w = vb[2] || 720, h = vb[3] || 260, k = 2.5;
  const copy = svg.cloneNode(true) as SVGElement; copy.setAttribute('width', String(w)); copy.setAttribute('height', String(h)); copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  try { await img.decode(); } catch { return null; }
  const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const g = cv.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'));
  return blob ? { id, data: new Uint8Array(await blob.arrayBuffer()), w, h } : null;
};

export async function toDocx(html: string): Promise<Uint8Array> {
  const doc = new DOMParser().parseFromString(html, 'text/html'), rtl = doc.documentElement.dir === 'rtl', byEl = new Map<Element, Pic>(), pics: Pic[] = [];
  for (const s of doc.querySelectorAll('svg')) { if (s.closest('.brand')) continue; const p = await picture(s, pics.length + 1); if (p) { pics.push(p); byEl.set(s, p); } }
  const c: Ctx = { rtl, pics, pic: (s) => byEl.get(s) }, body = blocks(doc.body, c, W), title = doc.title || 'SurgeSpace', mark = doc.querySelector('.acad')?.textContent ?? '';
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const style = (id: string, name: string, size: number, o: { b?: boolean; before?: number; after?: number; color?: string; level?: number; rule?: boolean }) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/>${o.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CCD5E1"/></w:pBdr>' : ''}<w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 80}"/>${o.level !== undefined ? `<w:outlineLvl w:val="${o.level}"/>` : ''}</w:pPr><w:rPr>${o.b ? '<w:b/><w:bCs/>' : ''}<w:color w:val="${o.color ?? '0F1B2D'}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const F = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Arial"/>', fld = (s: string) => `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="5B6880"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="5B6880"/></w:rPr><w:instrText xml:space="preserve"> ${s} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`, small = (s: string) => `<w:r><w:rPr><w:color w:val="5B6880"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${X(s)}</w:t></w:r>`;
  const files = [
    { name: '[Content_Types].xml', x: `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', x: `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', x: `${H}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${X(title)}</dc:title><dc:creator>SurgeSpace</dc:creator></cp:coreProperties>` },
    { name: 'word/document.xml', x: `${H}<w:document ${NS}><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="800" w:right="603" w:bottom="900" w:left="603" w:header="400" w:footer="420" w:gutter="0"/>${rtl ? '<w:bidi/>' : ''}</w:sectPr></w:body></w:document>` },
    { name: 'word/_rels/document.xml.rels', x: `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="${REL}/numbering" Target="numbering.xml"/><Relationship Id="rIdF" Type="${REL}/footer" Target="footer1.xml"/>${pics.map((p) => `<Relationship Id="img${p.id}" Type="${REL}/image" Target="media/chart${p.id}.png"/>`).join('')}</Relationships>` },
    { name: 'word/styles.xml', x: `${H}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${F}<w:color w:val="17202E"/><w:sz w:val="20"/><w:szCs w:val="20"/>${rtl ? '<w:lang w:bidi="ar-SA"/>' : ''}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${style('Title', 'Title', 52, { b: true, after: 160 })}${style('Heading1', 'heading 1', 29, { b: true, before: 320, after: 120, level: 0, rule: true })}${style('Heading2', 'heading 2', 22, { b: true, before: 200, after: 80, level: 1 })}</w:styles>` },
    { name: 'word/numbering.xml', x: `${H}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` },
    { name: 'word/footer1.xml', x: `${H}<w:ftr ${NS}><w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="DBE2EC"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${W}"/></w:tabs></w:pPr>${small(title)}<w:r><w:tab/></w:r>${fld('PAGE')}${small(' / ')}${fld('NUMPAGES')}</w:p>${mark ? `<w:p><w:pPr>${rtl ? '<w:bidi/>' : ''}<w:jc w:val="center"/></w:pPr><w:r><w:rPr>${rtl ? '<w:rtl/>' : ''}<w:b/><w:bCs/><w:color w:val="B45309"/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr><w:t xml:space="preserve">${X(mark)}</w:t></w:r></w:p>` : ''}</w:ftr>` },
  ].map((f) => ({ name: f.name, data: enc.encode(f.x) }));
  return zipStore([...files, ...pics.map((p) => ({ name: `word/media/chart${p.id}.png`, data: p.data }))]);
}
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
