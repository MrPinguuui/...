/* PDF-Import für VokabelTrainer
 * Liest PDFs mit pdf.js, gruppiert den Text zu Zeilen/Spalten und erkennt Vokabelpaare.
 * Unterstützte Layouts:
 *  - columns:        "der Keller   la cave" oder "der Keller - la cave" in einer Zeile
 *  - pagesAlternate: Seite 1 = Vorderseiten, Seite 2 = Rückseiten, Seite 3 = Vorderseiten, ...
 *  - halves:         erst alle Vorderseiten, danach alle Rückseiten (gleiche Reihenfolge)
 *  - alternateLines: Zeile 1 = Vorderseite, Zeile 2 = Rückseite, ...
 */
(function (global) {
  'use strict';

  const MODES = {
    columns: 'Spalten / Trennzeichen (beide Wörter in einer Zeile)',
    pagesAlternate: 'Seiten abwechselnd (Seite 1 = Vorderseite, Seite 2 = Rückseite, …)',
    halves: 'Erste Hälfte / zweite Hälfte (erst alle Vorderseiten, dann alle Rückseiten)',
    alternateLines: 'Zeilen abwechselnd (Zeile 1 = Vorderseite, Zeile 2 = Rückseite, …)'
  };

  // Überschriften, Seitenzahlen und ähnliches, das keine Vokabel ist
  const NOISE = /^(deutsch|französisch|franzoesisch|francais|français|german|french|vorderseite|rückseite|rueckseite|vokabeln|vokabelkarten|karteikarten|seite\s*\d+(\s*(\/|von)\s*\d+)?|page\s*\d+|\d+(\s*\/\s*\d+)?)$/i;

  // Trennzeichen innerhalb einer Zeile: ->, =>, →, " - ", " = ", " : ", " | ", ";" oder Tab
  const SEP = /\s*(?:->|=>|→|⇒)\s*|\s+[-–—−=|:]\s+|\s*;\s*|\t/;

  const clean = (s) => String(s).replace(/\s+/g, ' ').trim();

  function splitLine(text) {
    const m = SEP.exec(text);
    if (!m) return null;
    const a = text.slice(0, m.index).trim();
    const b = text.slice(m.index + m[0].length).trim();
    return a && b ? [a, b] : null;
  }

  /* ---------- Text -> Zeilen ---------- */
  function rowToCells(row) {
    row.items.sort((a, b) => a.x - b.x);
    const cells = [];
    let cur = null;
    for (const it of row.items) {
      if (!cur) {
        cur = { text: it.s, end: it.x + it.w, h: it.h };
        cells.push(cur);
        continue;
      }
      const gap = it.x - cur.end;
      const h = Math.max(cur.h, it.h);
      if (gap > Math.max(14, h * 2.2)) {
        cur = { text: it.s, end: it.x + it.w, h: it.h };
        cells.push(cur);
      } else {
        const needSpace = gap > h * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(it.s);
        cur.text += (needSpace ? ' ' : '') + it.s;
        cur.end = it.x + it.w;
      }
    }
    return cells.map((c) => clean(c.text)).filter(Boolean);
  }

  function buildLines(items) {
    const its = items
      .filter((it) => typeof it.str === 'string' && it.str !== '' && it.transform)
      .map((it) => ({
        s: it.str,
        x: it.transform[4],
        y: it.transform[5],
        w: it.width || 0,
        h: Math.abs(it.height || it.transform[3] || 10) || 10
      }));
    its.sort((a, b) => b.y - a.y || a.x - b.x);

    const rows = [];
    for (const it of its) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.y - it.y) <= Math.max(2, Math.min(last.h, it.h) * 0.45)) {
        last.items.push(it);
      } else {
        rows.push({ y: it.y, h: it.h, items: [it] });
      }
    }

    const lines = [];
    for (const row of rows) {
      const cells = rowToCells(row);
      if (cells.length) lines.push({ cells, text: cells.join(' ') });
    }
    return lines;
  }

  async function extract(buffer) {
    const lib = global.pdfjsLib;
    if (!lib) throw new Error('pdf.js wurde nicht geladen.');
    if (!lib.GlobalWorkerOptions.workerSrc) {
      lib.GlobalWorkerOptions.workerSrc = 'node_modules/pdfjs-dist/build/pdf.worker.js';
    }
    const task = lib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: 'node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      isEvalSupported: false
    });
    const pdf = await task.promise;
    const pages = [];
    try {
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        pages.push({ number: p, lines: buildLines(content.items) });
        page.cleanup();
      }
    } finally {
      await pdf.destroy();
    }
    return pages;
  }

  /* ---------- Zeilen -> Paare ---------- */
  function pageLines(page) {
    return page.lines.filter((l) => !NOISE.test(l.text));
  }

  function flatLines(pages) {
    const out = [];
    pages.forEach((p) => pageLines(p).forEach((l) => out.push(l)));
    return out;
  }

  function linePair(line) {
    const cells = line.cells.filter((c) => !/^\d+[.)]?$/.test(c));
    if (cells.length >= 2) return [cells[0], cells[1]];
    if (cells.length === 1) return splitLine(cells[0]);
    return null;
  }

  function dedupe(pairs) {
    const seen = new Set();
    return pairs.filter((p) => {
      const key = p.front.toLowerCase() + '\u0000' + p.back.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function buildPairs(pages, mode) {
    const raw = [];
    if (mode === 'columns') {
      flatLines(pages).forEach((l) => {
        const p = linePair(l);
        if (p) raw.push(p);
      });
    } else if (mode === 'pagesAlternate') {
      for (let k = 0; k + 1 < pages.length; k += 2) {
        const a = pageLines(pages[k]);
        const b = pageLines(pages[k + 1]);
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) raw.push([a[i].text, b[i].text]);
      }
    } else if (mode === 'halves') {
      const l = flatLines(pages);
      const h = Math.floor(l.length / 2);
      for (let i = 0; i < h; i++) raw.push([l[i].text, l[h + i].text]);
    } else if (mode === 'alternateLines') {
      const l = flatLines(pages);
      for (let i = 0; i + 1 < l.length; i += 2) raw.push([l[i].text, l[i + 1].text]);
    }
    return dedupe(
      raw
        .map((p) => ({ front: clean(p[0]), back: clean(p[1]) }))
        .filter((p) => p.front && p.back)
    );
  }

  /* ---------- Spracherkennung (Deutsch vs. Französisch, grob) ---------- */
  function langScore(text) {
    const s = String(text).toLowerCase().trim();
    let de = 0;
    let fr = 0;
    if (/^(der|die|das|ein|eine|dem|den)\s/.test(s)) de += 2;
    if (/^(le|la|les|un|une)\s|^l['’]/.test(s)) fr += 2;
    if (/^(faire|être|etre|avoir|aller|prendre|mettre)\b/.test(s)) fr += 2;
    if (/[äöüß]/.test(s)) de += 2;
    if (/[éèêëàâçôîïûùœ]/.test(s)) fr += 2;
    if (/\b(und|nicht|ist|mit|auch|sich|zu)\b/.test(s)) de += 1;
    if (/\b(et|est|pas|que|qui|dans|pour|avec|sur|je|tu|nous|vous)\b/.test(s)) fr += 1;
    if (/(ung|keit|heit|schaft|chen|lich)$/.test(s)) de += 1;
    if (/(tion|ment|eux|euse|age|ière|ette)$/.test(s)) fr += 1;
    if (!/\s/.test(s)) {
      if (/en$/.test(s)) de += 0.5;
      if (/(yer|ir|re|oir)$/.test(s)) fr += 0.5;
    }
    return de - fr;
  }

  function orientation(pairs) {
    let sum = 0;
    pairs.forEach((p) => {
      sum += Math.sign(langScore(p.front)) - Math.sign(langScore(p.back));
    });
    return { sum, consistency: pairs.length ? Math.abs(sum) / (2 * pairs.length) : 0 };
  }

  // Deutsch soll vorne stehen, wenn die Erkennung ausreichend sicher ist
  function orient(pairs) {
    const o = orientation(pairs);
    if (o.sum < 0 && o.consistency > 0.25) {
      return { pairs: pairs.map((p) => ({ front: p.back, back: p.front })), swapped: true };
    }
    return { pairs, swapped: false };
  }

  function parse(pages, mode) {
    const r = orient(buildPairs(pages, mode));
    return { mode, pairs: r.pairs, swapped: r.swapped };
  }

  function autoDetect(pages) {
    const lines = flatLines(pages);
    if (!lines.length) return { mode: 'halves', pairs: [], swapped: false };

    const col = buildPairs(pages, 'columns');
    if (col.length >= 2 && col.length / lines.length >= 0.6) return parse(pages, 'columns');

    const candidates = [];
    const sizes = pages.map((p) => pageLines(p).length);
    let alternateOk = pages.length >= 2 && pages.length % 2 === 0;
    for (let k = 0; alternateOk && k < pages.length; k += 2) {
      if (sizes[k] !== sizes[k + 1]) alternateOk = false;
    }
    if (alternateOk) candidates.push('pagesAlternate');
    if (lines.length >= 2 && lines.length % 2 === 0) candidates.push('halves', 'alternateLines');
    if (!candidates.length) candidates.push('halves');

    let best = null;
    for (const mode of candidates) {
      const quality = orientation(buildPairs(pages, mode)).consistency;
      if (!best || quality > best.quality + 1e-9) best = { mode, quality };
    }
    return parse(pages, best.mode);
  }

  global.PdfImport = { MODES, extract, parse, autoDetect, buildPairs, splitLine };
})(window);