(() => {
  'use strict';

  /* =====================================================================
     Hilfsfunktionen
     ===================================================================== */
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const app = $('#app');

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (ch) => ESC[ch]);
  const clampInt = (v, min, max) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
  };
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const uniqItems = (items) => {
    const seen = new Set();
    return items.filter((i) => {
      if (seen.has(i.id)) return false;
      seen.add(i.id);
      return true;
    });
  };
  const pickDir = (d) => (d === 'mix' ? (Math.random() < 0.5 ? 'ab' : 'ba') : d);
  const fmtRate = (r) => (r === null ? '–' : r + ' %');
  const wordsLabel = (n) => n + (n === 1 ? ' Wort' : ' Wörter');

  /* =====================================================================
     Zustand & Speicherung
     ===================================================================== */
  const state = {
    data: { version: 1, sets: [] },
    view: 'home',
    setId: null,
    editor: null,
    session: null,
    result: null,
    dir: 'ab'
  };

  const getSet = (id) => state.data.sets.find((s) => s.id === id);

  const Store = {
    async load() {
      if (window.api) return window.api.loadData();
      const raw = localStorage.getItem('vokabeltrainer-data');
      return raw ? JSON.parse(raw) : null;
    },
    async save(data) {
      if (window.api) return window.api.saveData(data);
      localStorage.setItem('vokabeltrainer-data', JSON.stringify(data));
      return true;
    }
  };

  let saveChain = Promise.resolve();
  function persist() {
    saveChain = saveChain
      .then(() => Store.save(state.data))
      .catch((err) => {
        console.error(err);
        toast('Speichern fehlgeschlagen: ' + (err && err.message ? err.message : err), 'error');
      });
  }

  function normalizeData(raw) {
    const src = raw && Array.isArray(raw.sets) ? raw : { sets: [] };
    return {
      version: 1,
      sets: src.sets.map((s) => ({
        id: s.id || uid(),
        name: String(s.name || 'Unbenannt'),
        langA: String(s.langA || 'Deutsch'),
        langB: String(s.langB || 'Französisch'),
        created: Number(s.created) || Date.now(),
        cards: (Array.isArray(s.cards) ? s.cards : []).map((c) => ({
          id: c.id || uid(),
          front: String(c.front || ''),
          back: String(c.back || ''),
          level: clampInt(c.level, 0, 5),
          correct: clampInt(c.correct, 0, 1e9),
          wrong: clampInt(c.wrong, 0, 1e9),
          last: Number(c.last) || 0
        }))
      }))
    };
  }

  /* =====================================================================
     Karten-Logik (Statistik & Spaced Repetition)
     ===================================================================== */
  const LEVEL_WEIGHT = [10, 6, 3, 1.5, 0.8, 0.4];

  const newCard = (front, back) => ({ id: uid(), front, back, level: 0, correct: 0, wrong: 0, last: 0 });
  const isKnown = (c) => c.level >= 3;
  const isDifficult = (c) => c.correct + c.wrong > 0 && !isKnown(c) && c.wrong >= c.correct;

  function setStats(set) {
    let known = 0, difficult = 0, correct = 0, wrong = 0, seen = 0;
    for (const c of set.cards) {
      if (isKnown(c)) known++;
      if (isDifficult(c)) difficult++;
      correct += c.correct;
      wrong += c.wrong;
      if (c.correct + c.wrong > 0) seen++;
    }
    const attempts = correct + wrong;
    return {
      total: set.cards.length,
      known,
      difficult,
      correct,
      wrong,
      seen,
      rate: attempts ? Math.round((correct / attempts) * 100) : null
    };
  }

  function record(card, ok) {
    if (ok) {
      card.correct++;
      card.level = Math.min(5, card.level + 1);
    } else {
      card.wrong++;
      card.level = Math.max(0, card.level - 2);
    }
    card.last = Date.now();
    persist();
  }

  function weight(c) {
    const base = LEVEL_WEIGHT[c.level] !== undefined ? LEVEL_WEIGHT[c.level] : 1;
    const attempts = c.correct + c.wrong;
    const failRatio = attempts ? c.wrong / attempts : 0.5;
    const unseen = attempts === 0 ? 2 : 1;
    const ageDays = c.last ? (Date.now() - c.last) / 86400000 : 0;
    const recency = c.last ? 1 + Math.min(ageDays, 7) / 7 : 1;
    return base * (1 + failRatio * 2) * unseen * recency;
  }

  function weightedPick(cards, excludeId) {
    const pool = cards.length > 1 ? cards.filter((c) => c.id !== excludeId) : cards;
    const weights = pool.map(weight);
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  function faces(set, card, dir) {
    if (dir === 'ba') return { q: card.back, a: card.front, ql: set.langB, al: set.langA, dir: 'ba' };
    return { q: card.front, a: card.back, ql: set.langA, al: set.langB, dir: 'ab' };
  }

  const normText = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').trim();
  const stripAccents = (s) => normText(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function checkAnswer(input, correct) {
    const alternatives = [correct].concat(correct.split(/\s*[;/]\s*/)).filter(Boolean);
    if (alternatives.some((a) => normText(a) === normText(input))) return 'exact';
    if (alternatives.some((a) => stripAccents(a) === stripAccents(input))) return 'accent';
    return 'wrong';
  }

  const levelDots = (level) =>
    '<span class="dots" title="Stufe ' + level + ' von 5">' +
    [1, 2, 3, 4, 5].map((i) => '<i class="' + (i <= level ? 'on' : '') + '"></i>').join('') +
    '</span>';

  /* =====================================================================
     UI-Helfer: Toast, Loading, Bestätigungsdialog
     ===================================================================== */
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    }, 3800);
  }

  function showLoading(text) {
    $('#loadingText').textContent = text || 'Bitte warten …';
    $('#loading').hidden = false;
  }
  function hideLoading() {
    $('#loading').hidden = true;
  }

  function confirmDialog(title, text, okLabel, danger) {
    return new Promise((resolve) => {
      const root = $('#modal-root');
      root.innerHTML =
        '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">' +
        '<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' +
        '<div class="modal-actions">' +
        '<button class="btn" data-modal="cancel">Abbrechen</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" data-modal="ok">' + esc(okLabel || 'OK') + '</button>' +
        '</div></div></div>';
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(false);
        }
      };
      const close = (value) => {
        root.innerHTML = '';
        root.onclick = null;
        document.removeEventListener('keydown', onKey, true);
        resolve(value);
      };
      root.onclick = (e) => {
        const btn = e.target.closest('[data-modal]');
        if (btn) close(btn.dataset.modal === 'ok');
        else if (e.target.classList.contains('modal-backdrop')) close(false);
      };
      document.addEventListener('keydown', onKey, true);
    });
  }

  /* =====================================================================
     Navigation & Rendering
     ===================================================================== */
  function go(view, opts) {
    state.view = view;
    if (opts && opts.setId !== undefined) state.setId = opts.setId;
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    if (['cards', 'quiz', 'learn'].includes(state.view) && !state.session) state.view = 'home';
    if (state.view === 'result' && !state.result) state.view = 'home';
    if (state.view === 'editor' && !state.editor) state.view = 'home';
    if (state.view === 'set' && !getSet(state.setId)) state.view = 'home';

    app.innerHTML = views[state.view]();

    $$('.nav-btn').forEach((btn) => {
      const isStats = btn.dataset.nav === 'stats';
      btn.classList.toggle('active', isStats ? state.view === 'stats' : state.view !== 'stats');
    });

    const focusEl = $('[data-autofocus]');
    if (focusEl) focusEl.focus();
  }

  /* =====================================================================
     Ansicht: Startseite
     ===================================================================== */
  function homeView() {
    const sets = state.data.sets;
    const words = sets.reduce((n, s) => n + s.cards.length, 0);

    const cards = sets
      .map((s) => {
        const st = setStats(s);
        const pct = st.total ? Math.round((st.known / st.total) * 100) : 0;
        return (
          '<div class="card set-card" role="button" tabindex="0" data-action="open-set" data-id="' + esc(s.id) + '">' +
          '<h3>' + esc(s.name) + '</h3>' +
          '<p class="muted">' + esc(s.langA) + ' → ' + esc(s.langB) + '</p>' +
          '<div class="progress"><span style="width:' + pct + '%"></span></div>' +
          '<div class="meta"><span>' + wordsLabel(st.total) + '</span><span>' + st.known + ' bekannt</span></div>' +
          '</div>'
        );
      })
      .join('');

    const body = sets.length
      ? '<div class="set-grid">' + cards + '</div>'
      : '<div class="empty"><div class="emoji">📚</div><h2>Noch keine Lernsets</h2>' +
        '<p>Lege ein Lernset an oder importiere Vokabeln aus einer PDF-Datei.</p>' +
        '<div class="actions" style="justify-content:center">' +
        '<button class="btn" data-action="import-pdf">📄 PDF importieren</button>' +
        '<button class="btn primary" data-action="new-set">+ Neues Lernset</button></div></div>';

    return (
      '<section class="page-head"><div><h1>Meine Lernsets</h1>' +
      '<p class="muted">' + sets.length + (sets.length === 1 ? ' Set' : ' Sets') + ' · ' + wordsLabel(words) + '</p></div>' +
      '<div class="actions">' +
      '<button class="btn" data-action="import-pdf">📄 PDF importieren</button>' +
      '<button class="btn primary" data-action="new-set">+ Neues Lernset</button></div></section>' +
      body +
      '<p class="hint" style="margin-top:22px">Tipp: PDF-Dateien lassen sich auch per Drag &amp; Drop in das Fenster ziehen.</p>'
    );
  }

  /* =====================================================================
     Ansicht: Lernset-Detail
     ===================================================================== */
  function setView() {
    const set = getSet(state.setId);
    const st = setStats(set);
    const none = set.cards.length === 0;

    const rows = set.cards
      .map(
        (c) =>
          '<tr><td>' + esc(c.front) + '</td><td>' + esc(c.back) + '</td>' +
          '<td>' + levelDots(c.level) + (isDifficult(c) ? '<span class="tag">schwer</span>' : '') + '</td>' +
          '<td class="num-col"><span class="ok-txt">' + c.correct + '</span> / <span class="bad-txt">' + c.wrong + '</span></td></tr>'
      )
      .join('');

    return (
      '<button class="back-link" data-action="back-home">← Alle Lernsets</button>' +
      '<section class="page-head"><div><h1>' + esc(set.name) + '</h1>' +
      '<p class="muted">' + esc(set.langA) + ' → ' + esc(set.langB) + ' · ' + wordsLabel(st.total) + '</p></div>' +
      '<div class="actions">' +
      '<button class="btn" data-action="edit-set">✏️ Bearbeiten</button>' +
      '<button class="btn" data-action="reset-progress">↺ Fortschritt zurücksetzen</button>' +
      '<button class="btn danger-outline" data-action="delete-set">🗑 Löschen</button></div></section>' +
      '<div class="toolbar"><label class="inline">Abfrage-Richtung ' +
      '<select data-field="dir">' +
      '<option value="ab"' + (state.dir === 'ab' ? ' selected' : '') + '>' + esc(set.langA) + ' → ' + esc(set.langB) + '</option>' +
      '<option value="ba"' + (state.dir === 'ba' ? ' selected' : '') + '>' + esc(set.langB) + ' → ' + esc(set.langA) + '</option>' +
      '<option value="mix"' + (state.dir === 'mix' ? ' selected' : '') + '>Gemischt</option>' +
      '</select></label></div>' +
      '<div class="modes">' +
      '<button class="mode" data-action="start-cards"' + (none ? ' disabled' : '') + '>🃏<strong>Karteikarten</strong><span>Umdrehen und selbst bewerten</span></button>' +
      '<button class="mode" data-action="start-quiz"' + (set.cards.length < 2 ? ' disabled' : '') + '>📝<strong>Quiz</strong><span>Multiple Choice mit 4 Antworten</span></button>' +
      '<button class="mode" data-action="start-learn"' + (none ? ' disabled' : '') + '>🧠<strong>Lernen</strong><span>Schwere Wörter kommen öfter</span></button>' +
      '</div>' +
      '<div class="tiles">' +
      '<div class="tile"><div class="value">' + st.total + '</div><div class="label">Wörter gesamt</div></div>' +
      '<div class="tile green"><div class="value">' + st.known + '</div><div class="label">Bekannt</div></div>' +
      '<div class="tile red"><div class="value">' + st.difficult + '</div><div class="label">Schwierig</div></div>' +
      '<div class="tile"><div class="value">' + fmtRate(st.rate) + '</div><div class="label">Erfolgsquote</div></div>' +
      '</div>' +
      '<section class="panel"><div class="panel-head"><h2>Alle Vokabeln</h2></div>' +
      (none
        ? '<p class="muted">Dieses Set enthält noch keine Vokabeln.</p>'
        : '<div class="table-wrap"><table><thead><tr><th>' + esc(set.langA) + '</th><th>' + esc(set.langB) +
          '</th><th>Stufe</th><th>Richtig / Falsch</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      '</section>'
    );
  }

  /* =====================================================================
     Ansicht: Editor (manuell & PDF-Import)
     ===================================================================== */
  function newEditor(o) {
    const opt = o || {};
    return {
      id: opt.id || null,
      name: opt.name || '',
      langA: opt.langA || 'Deutsch',
      langB: opt.langB || 'Französisch',
      cards: opt.cards || [newCard('', ''), newCard('', ''), newCard('', '')],
      pdf: opt.pdf || null
    };
  }

  function rowsHtml() {
    const ed = state.editor;
    if (!ed.cards.length) {
      return '<p class="muted empty-rows">Noch keine Vokabeln. Füge eine Zeile hinzu oder wähle oben einen anderen Erkennungsmodus.</p>';
    }
    return ed.cards
      .map(
        (c, i) =>
          '<div class="row"><span class="num">' + (i + 1) + '</span>' +
          '<input type="text" data-field="front" data-idx="' + i + '" value="' + esc(c.front) + '" placeholder="' + esc(ed.langA) + '" autocomplete="off">' +
          '<input type="text" data-field="back" data-idx="' + i + '" value="' + esc(c.back) + '" placeholder="' + esc(ed.langB) + '" autocomplete="off">' +
          '<button class="icon-btn" data-action="del-row" data-idx="' + i + '" title="Zeile löschen" aria-label="Zeile löschen">✕</button></div>'
      )
      .join('');
  }

  function refreshRows() {
    const rows = $('#rows');
    if (rows) rows.innerHTML = rowsHtml();
    const count = $('#rowCount');
    if (count) count.textContent = state.editor.cards.length;
  }

  function editorView() {
    const ed = state.editor;
    let pdfPanel = '';
    if (ed.pdf) {
      const options = Object.keys(PdfImport.MODES)
        .map((k) => '<option value="' + k + '"' + (ed.pdf.mode === k ? ' selected' : '') + '>' + esc(PdfImport.MODES[k]) + '</option>')
        .join('');
      pdfPanel =
        '<section class="panel pdf-panel"><div class="panel-head"><h2>📄 PDF-Import</h2>' +
        '<span class="muted small">' + esc(ed.pdf.fileName) + ' · ' + ed.pdf.pages.length + (ed.pdf.pages.length === 1 ? ' Seite' : ' Seiten') + '</span></div>' +
        '<label class="field"><span>Erkennungsmodus</span><select data-field="pdfMode">' + options + '</select></label>' +
        '<p class="muted small hint" style="text-align:left">Automatisch erkannt: <b>' + esc(PdfImport.MODES[ed.pdf.detected]) +
        '</b>. Passen die Paare nicht, wähle oben einen anderen Modus oder tausche die Seiten. Alle Felder lassen sich nachträglich bearbeiten.</p></section>';
    }

    return (
      '<section class="page-head"><div><h1>' + (ed.id ? 'Lernset bearbeiten' : 'Neues Lernset') + '</h1>' +
      '<p class="muted">Name festlegen und Vokabeln eintragen.</p></div></section>' +
      '<section class="panel"><div class="form-grid">' +
      '<label class="field span2"><span>Name des Lernsets</span><input type="text" data-field="name" value="' + esc(ed.name) + '" placeholder="z. B. Wohnen &amp; Haushalt" maxlength="80"></label>' +
      '<label class="field"><span>Sprache A (Vorderseite)</span><input type="text" data-field="langA" value="' + esc(ed.langA) + '" maxlength="30"></label>' +
      '<label class="field"><span>Sprache B (Rückseite)</span><input type="text" data-field="langB" value="' + esc(ed.langB) + '" maxlength="30"></label>' +
      '</div></section>' +
      pdfPanel +
      '<section class="panel"><div class="panel-head"><h2>Vokabeln (<span id="rowCount">' + ed.cards.length + '</span>)</h2>' +
      '<div class="actions"><button class="btn small" data-action="swap-cols">⇄ Seiten tauschen</button>' +
      '<button class="btn small" data-action="add-row">+ Zeile</button></div></div>' +
      '<details class="bulk"><summary>Mehrere Vokabeln als Text einfügen</summary>' +
      '<p class="muted small" style="margin-top:8px">Eine Vokabel pro Zeile, getrennt durch " - ", "=", ";" oder "→".</p>' +
      '<textarea id="bulk" rows="5" placeholder="der Keller - la cave"></textarea>' +
      '<button class="btn small" data-action="bulk-add">Hinzufügen</button></details>' +
      '<div id="rows" class="rows">' + rowsHtml() + '</div></section>' +
      '<div class="footer-actions"><button class="btn" data-action="cancel-edit">Abbrechen</button>' +
      '<button class="btn primary" data-action="save-set">💾 Speichern</button></div>'
    );
  }

  function reparsePdf(mode) {
    const ed = state.editor;
    if (!ed || !ed.pdf) return;
    const r = PdfImport.parse(ed.pdf.pages, mode);
    ed.pdf.mode = mode;
    ed.cards = r.pairs.map((p) => newCard(p.front, p.back));
    refreshRows();
    if (!r.pairs.length) toast('In diesem Modus wurden keine Paare erkannt.', 'error');
  }

  /* =====================================================================
     PDF-Import
     ===================================================================== */
  async function importPdfFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      toast('Bitte eine PDF-Datei auswählen.', 'error');
      return;
    }
    showLoading('PDF wird gelesen …');
    try {
      const buffer = await file.arrayBuffer();
      const pages = await PdfImport.extract(buffer);
      const auto = PdfImport.autoDetect(pages);
      state.editor = newEditor({
        name: file.name.replace(/\.pdf$/i, ''),
        langA: 'Deutsch',
        langB: 'Französisch',
        cards: auto.pairs.map((p) => newCard(p.front, p.back)),
        pdf: { fileName: file.name, pages, mode: auto.mode, detected: auto.mode }
      });
      go('editor');
      if (auto.pairs.length) toast(auto.pairs.length + ' Vokabelpaare erkannt – bitte kurz prüfen.', 'success');
      else toast('Keine Vokabelpaare erkannt. Probiere einen anderen Erkennungsmodus.', 'error');
    } catch (err) {
      console.error(err);
      toast('PDF konnte nicht gelesen werden: ' + (err && err.message ? err.message : err), 'error');
    } finally {
      hideLoading();
    }
  }

  /* =====================================================================
     Sitzungen: Karteikarten
     ===================================================================== */
  function startCards(items) {
    const set = getSet(state.setId);
    if (!set || !set.cards.length) return;
    const list = items || shuffle(set.cards).map((c) => ({ id: c.id, dir: pickDir(state.dir) }));
    state.session = { type: 'cards', setId: set.id, items: list, idx: 0, flipped: false, correct: 0, wrong: 0, missed: [] };
    go('cards');
  }

  function cardsView() {
    const s = state.session;
    const set = getSet(s.setId);
    const total = s.items.length;
    const it = s.items[s.idx];
    const card = set.cards.find((c) => c.id === it.id);
    if (!card) return '<p class="muted">Karte nicht gefunden.</p>';
    const f = faces(set, card, it.dir);
    const pct = Math.round((s.idx / total) * 100);

    return (
      '<div class="study' + (s.flipped ? ' flipped' : '') + '">' +
      '<div class="study-head"><button class="btn ghost" data-action="quit-session">✕ Beenden</button>' +
      '<div class="progress-wrap"><div class="progress"><span style="width:' + pct + '%"></span></div>' +
      '<span class="count">' + (s.idx + 1) + '/' + total + ' Wörter</span></div></div>' +
      '<div class="chips"><span class="chip">✓ ' + s.correct + ' gewusst</span><span class="chip">✗ ' + s.wrong + ' nicht gewusst</span></div>' +
      '<div class="flip-card" data-action="flip"><div class="flip-inner">' +
      '<div class="face front"><small>' + esc(f.ql) + '</small><p>' + esc(f.q) + '</p></div>' +
      '<div class="face back"><small>' + esc(f.al) + '</small><p>' + esc(f.a) + '</p></div>' +
      '</div></div>' +
      '<p class="hint">Karte anklicken oder Leertaste drücken · danach ← nicht gewusst / → gewusst</p>' +
      '<div class="reveal"><button class="btn primary big" data-action="flip">Antwort anzeigen</button></div>' +
      '<div class="judge"><button class="btn danger-outline big" data-action="judge-no">✗ Nicht gewusst</button>' +
      '<button class="btn success big" data-action="judge-yes">✓ Gewusst</button></div>' +
      '</div>'
    );
  }

  function toggleFlip() {
    const s = state.session;
    if (!s || s.type !== 'cards') return;
    s.flipped = !s.flipped;
    const box = $('.study');
    if (box) box.classList.toggle('flipped', s.flipped);
  }

  function judgeCard(ok) {
    const s = state.session;
    if (!s || s.type !== 'cards' || !s.flipped) return;
    const set = getSet(s.setId);
    const it = s.items[s.idx];
    const card = set.cards.find((c) => c.id === it.id);
    if (card) record(card, ok);
    if (ok) s.correct++;
    else {
      s.wrong++;
      s.missed.push(it);
    }
    s.idx++;
    s.flipped = false;
    if (s.idx >= s.items.length) finishSession();
    else render();
  }

  /* =====================================================================
     Sitzungen: Multiple-Choice-Quiz
     ===================================================================== */
  function startQuiz(items) {
    const set = getSet(state.setId);
    if (!set) return;
    if (set.cards.length < 2) {
      toast('Für das Quiz werden mindestens 2 Vokabeln benötigt.', 'error');
      return;
    }
    const list = items || shuffle(set.cards).map((c) => ({ id: c.id, dir: pickDir(state.dir) }));
    state.session = {
      type: 'quiz', setId: set.id, items: list, idx: 0,
      score: 0, correct: 0, wrong: 0, missed: [], answered: false, chosen: null, q: null
    };
    buildQuestion();
    go('quiz');
  }

  function buildQuestion() {
    const s = state.session;
    const set = getSet(s.setId);
    const it = s.items[s.idx];
    const card = set.cards.find((c) => c.id === it.id);
    const f = faces(set, card, it.dir);
    const options = [f.a];
    const seen = new Set([normText(f.a)]);
    for (const c of shuffle(set.cards.filter((x) => x.id !== card.id))) {
      const text = it.dir === 'ba' ? c.front : c.back;
      const key = normText(text);
      if (!seen.has(key)) {
        seen.add(key);
        options.push(text);
      }
      if (options.length >= 4) break;
    }
    const mixed = shuffle(options);
    s.q = { q: f.q, ql: f.ql, al: f.al, options: mixed, correct: mixed.indexOf(f.a) };
    s.answered = false;
    s.chosen = null;
  }

  function quizView() {
    const s = state.session;
    const total = s.items.length;
    const q = s.q;
    const pct = Math.round(((s.idx + (s.answered ? 1 : 0)) / total) * 100);
    const last = s.idx >= total - 1;

    const options = q.options
      .map((o, i) => {
        let cls = 'option';
        if (s.answered) {
          if (i === q.correct) cls += ' correct';
          else if (i === s.chosen) cls += ' wrong';
          else cls += ' dim';
        }
        return (
          '<button class="' + cls + '" data-action="choose" data-i="' + i + '"' + (s.answered ? ' disabled' : '') + '>' +
          '<span class="key">' + (i + 1) + '</span><span>' + esc(o) + '</span></button>'
        );
      })
      .join('');

    return (
      '<div class="study">' +
      '<div class="study-head"><button class="btn ghost" data-action="quit-session">✕ Beenden</button>' +
      '<div class="progress-wrap"><div class="progress"><span style="width:' + pct + '%"></span></div>' +
      '<span class="count">' + (s.idx + 1) + '/' + total + ' Wörter</span></div></div>' +
      '<div class="chips"><span class="chip score">Punkte: ' + s.score + '</span>' +
      '<span class="chip">✓ ' + s.correct + '</span><span class="chip">✗ ' + s.wrong + '</span></div>' +
      '<div class="quiz-card"><small>' + esc(q.ql) + ' → ' + esc(q.al) + '</small><p class="big-word">' + esc(q.q) + '</p></div>' +
      '<div class="options">' + options + '</div>' +
      (s.answered
        ? '<div class="next-row"><button class="btn primary big" data-action="quiz-next">' + (last ? 'Ergebnis anzeigen' : 'Weiter') + ' ↵</button></div>'
        : '<p class="hint">Tipp: Antworten lassen sich mit den Tasten 1–4 wählen.</p>') +
      '</div>'
    );
  }

  function chooseOption(i) {
    const s = state.session;
    if (!s || s.type !== 'quiz' || s.answered) return;
    const set = getSet(s.setId);
    const it = s.items[s.idx];
    const card = set.cards.find((c) => c.id === it.id);
    const ok = i === s.q.correct;
    s.answered = true;
    s.chosen = i;
    if (card) record(card, ok);
    if (ok) {
      s.score += 10;
      s.correct++;
    } else {
      s.wrong++;
      s.missed.push(it);
    }
    render();
  }

  function quizNext() {
    const s = state.session;
    if (!s || s.type !== 'quiz' || !s.answered) return;
    s.idx++;
    if (s.idx >= s.items.length) {
      finishSession();
    } else {
      buildQuestion();
      render();
    }
  }

  /* =====================================================================
     Sitzungen: Lernen-Modus (gewichtete Wiederholung)
     ===================================================================== */
  function startLearn() {
    const set = getSet(state.setId);
    if (!set || !set.cards.length) return;
    const total = Math.min(20, Math.max(8, set.cards.length * 2));
    state.session = {
      type: 'learn', setId: set.id, total, asked: 0, correct: 0, wrong: 0, missed: [],
      phase: 'ask', cur: null, last: null, input: '', verdict: null, ok: false
    };
    pickNextLearn();
    go('learn');
  }

  function pickNextLearn() {
    const s = state.session;
    const set = getSet(s.setId);
    const card = weightedPick(set.cards, s.last);
    s.cur = { id: card.id, dir: pickDir(state.dir) };
    s.phase = 'ask';
    s.verdict = null;
    s.input = '';
    s.ok = false;
  }

  function learnView() {
    const s = state.session;
    const set = getSet(s.setId);
    const card = set.cards.find((c) => c.id === s.cur.id);
    const f = faces(set, card, s.cur.dir);
    const st = setStats(set);
    const pct = Math.round((s.asked / s.total) * 100);

    let body;
    if (s.phase === 'ask') {
      body =
        '<div class="learn-card"><small>' + esc(f.ql) + '</small><p class="big-word">' + esc(f.q) + '</p></div>' +
        '<div class="answer-box"><label for="answerInput">Übersetzung auf ' + esc(f.al) + '</label>' +
        '<input id="answerInput" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" data-autofocus placeholder="Antwort eingeben …">' +
        '<div class="btn-row"><button class="btn" data-action="learn-skip">Weiß ich nicht</button>' +
        '<button class="btn primary" data-action="learn-check">Prüfen ↵</button></div></div>';
    } else {
      let msg = s.ok ? 'Richtig!' : 'Leider falsch.';
      if (s.verdict === 'skip') msg = 'Kein Problem – das lernst du noch.';
      if (s.verdict === 'accent') msg = 'Richtig! Achte auf die genaue Schreibweise.';
      if (s.verdict === 'override') msg = 'Als richtig gewertet.';
      body =
        '<div class="learn-card"><small>' + esc(f.ql) + '</small><p class="big-word">' + esc(f.q) + '</p></div>' +
        '<div class="feedback ' + (s.ok ? 'ok' : 'bad') + '"><strong>' + msg + '</strong>' +
        (s.verdict !== 'skip' && s.input ? '<p>Deine Antwort: <em>' + esc(s.input) + '</em></p>' : '') +
        '<p>Richtige Antwort: <b>' + esc(f.a) + '</b></p></div>' +
        '<div class="btn-row">' +
        (!s.ok ? '<button class="btn" data-action="learn-override">Doch richtig</button>' : '') +
        '<button class="btn primary" data-action="learn-next">Weiter ↵</button></div>';
    }

    return (
      '<div class="study">' +
      '<div class="study-head"><button class="btn ghost" data-action="quit-session">✕ Beenden</button>' +
      '<div class="progress-wrap"><div class="progress"><span style="width:' + pct + '%"></span></div>' +
      '<span class="count">' + Math.min(s.asked + 1, s.total) + '/' + s.total + ' Fragen</span></div></div>' +
      '<div class="chips"><span class="chip">' + levelDots(card.level) + ' Stufe ' + card.level + '/5</span>' +
      '<span class="chip">✓ ' + s.correct + '</span><span class="chip">✗ ' + s.wrong + '</span>' +
      '<span class="chip">Set: ' + st.known + '/' + st.total + ' bekannt</span></div>' +
      body + '</div>'
    );
  }

  function submitLearn(giveUp) {
    const s = state.session;
    if (!s || s.type !== 'learn' || s.phase !== 'ask') return;
    const set = getSet(s.setId);
    const card = set.cards.find((c) => c.id === s.cur.id);
    const f = faces(set, card, s.cur.dir);
    const input = $('#answerInput');
    const value = input ? input.value : '';

    if (giveUp) {
      s.verdict = 'skip';
      s.ok = false;
    } else {
      if (!value.trim()) {
        if (input) input.focus();
        return;
      }
      s.verdict = checkAnswer(value, f.a);
      s.ok = s.verdict === 'exact' || s.verdict === 'accent';
    }
    s.input = value;
    s.phase = 'feedback';
    render();
  }

  function nextLearn() {
    const s = state.session;
    if (!s || s.type !== 'learn' || s.phase !== 'feedback') return;
    const set = getSet(s.setId);
    const card = set.cards.find((c) => c.id === s.cur.id);
    if (card) record(card, s.ok);
    s.asked++;
    if (s.ok) s.correct++;
    else {
      s.wrong++;
      s.missed.push(s.cur);
    }
    s.last = s.cur.id;
    if (s.asked >= s.total) finishSession();
    else {
      pickNextLearn();
      render();
    }
  }

  /* =====================================================================
     Ergebnis
     ===================================================================== */
  function finishSession() {
    const s = state.session;
    state.result = {
      type: s.type,
      setId: s.setId,
      total: s.items ? s.items.length : s.total,
      correct: s.correct,
      wrong: s.wrong,
      score: s.type === 'quiz' ? s.score : null,
      missed: s.missed.slice()
    };
    go('result');
  }

  function resultView() {
    const r = state.result;
    const set = getSet(r.setId);
    const pct = r.total ? Math.round((r.correct / r.total) * 100) : 0;
    const emoji = pct >= 80 ? '🎉' : pct >= 50 ? '👍' : '💪';
    const title = { cards: 'Karteikarten', quiz: 'Quiz', learn: 'Lernen' }[r.type];
    const missedCount = uniqItems(r.missed).length;

    return (
      '<section class="card result"><div class="emoji">' + emoji + '</div>' +
      '<h2>' + title + ' abgeschlossen</h2>' +
      '<div class="percent">' + pct + ' %</div>' +
      '<p class="muted">' + esc(set ? set.name : '') + '</p>' +
      '<div class="tiles">' +
      '<div class="tile green"><div class="value">' + r.correct + '</div><div class="label">Richtig</div></div>' +
      '<div class="tile red"><div class="value">' + r.wrong + '</div><div class="label">Falsch</div></div>' +
      (r.score !== null ? '<div class="tile"><div class="value">' + r.score + '</div><div class="label">Punkte</div></div>' : '') +
      '</div>' +
      '<div class="btn-row">' +
      (missedCount && r.type !== 'learn' ? '<button class="btn" data-action="retry-missed">Nur Fehler wiederholen (' + missedCount + ')</button>' : '') +
      '<button class="btn" data-action="restart">Nochmal</button>' +
      '<button class="btn primary" data-action="to-set">Zum Lernset</button></div></section>'
    );
  }

  /* =====================================================================
     Statistik
     ===================================================================== */
  function statsView() {
    const sets = state.data.sets;
    if (!sets.length) {
      return '<section class="page-head"><h1>Statistik</h1></section>' +
        '<div class="empty"><div class="emoji">📊</div><h2>Noch keine Daten</h2><p>Lege ein Lernset an, um deine Statistik zu sehen.</p></div>';
    }

    let total = 0, known = 0, difficult = 0, correct = 0, wrong = 0;
    const hard = [];
    const rows = sets
      .map((s) => {
        const st = setStats(s);
        total += st.total;
        known += st.known;
        difficult += st.difficult;
        correct += st.correct;
        wrong += st.wrong;
        s.cards.forEach((c) => {
          if (isDifficult(c)) hard.push({ c, s });
        });
        const pct = st.total ? Math.round((st.known / st.total) * 100) : 0;
        return (
          '<tr><td><b>' + esc(s.name) + '</b><div class="muted small">' + esc(s.langA) + ' → ' + esc(s.langB) + '</div></td>' +
          '<td>' + st.total + '</td><td class="ok-txt">' + st.known + '</td><td class="bad-txt">' + st.difficult + '</td>' +
          '<td>' + fmtRate(st.rate) + '</td>' +
          '<td class="bar-cell"><div class="progress"><span style="width:' + pct + '%"></span></div></td></tr>'
        );
      })
      .join('');
    const attempts = correct + wrong;
    const rate = attempts ? Math.round((correct / attempts) * 100) : null;

    hard.sort((a, b) => b.c.wrong - a.c.wrong || a.c.level - b.c.level);
    const hardRows = hard
      .slice(0, 15)
      .map(
        (h) =>
          '<tr><td>' + esc(h.c.front) + '</td><td>' + esc(h.c.back) + '</td><td class="muted">' + esc(h.s.name) + '</td>' +
          '<td class="num-col"><span class="ok-txt">' + h.c.correct + '</span> / <span class="bad-txt">' + h.c.wrong + '</span></td></tr>'
      )
      .join('');

    return (
      '<section class="page-head"><div><h1>Statistik</h1><p class="muted">Dein Lernfortschritt über alle Sets</p></div></section>' +
      '<div class="tiles">' +
      '<div class="tile"><div class="value">' + total + '</div><div class="label">Wörter gesamt</div></div>' +
      '<div class="tile green"><div class="value">' + known + '</div><div class="label">Bekannte Wörter</div></div>' +
      '<div class="tile red"><div class="value">' + difficult + '</div><div class="label">Schwierige Wörter</div></div>' +
      '<div class="tile"><div class="value">' + fmtRate(rate) + '</div><div class="label">Erfolgsquote</div></div>' +
      '</div>' +
      '<section class="panel"><div class="panel-head"><h2>Pro Lernset</h2></div><div class="table-wrap"><table>' +
      '<thead><tr><th>Lernset</th><th>Wörter</th><th>Bekannt</th><th>Schwierig</th><th>Erfolg</th><th>Fortschritt</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div></section>' +
      '<section class="panel"><div class="panel-head"><h2>Schwierigste Wörter</h2></div>' +
      (hardRows
        ? '<div class="table-wrap"><table><thead><tr><th>Vorderseite</th><th>Rückseite</th><th>Set</th><th>Richtig / Falsch</th></tr></thead><tbody>' + hardRows + '</tbody></table></div>'
        : '<p class="muted">Aktuell gibt es keine schwierigen Wörter – weiter so!</p>') +
      '</section>'
    );
  }

  const views = {
    home: homeView,
    set: setView,
    editor: editorView,
    cards: cardsView,
    quiz: quizView,
    learn: learnView,
    result: resultView,
    stats: statsView
  };

  /* =====================================================================
     Aktionen
     ===================================================================== */
  const actions = {
    'open-set': (el) => go('set', { setId: el.dataset.id }),
    'back-home': () => go('home'),
    'to-set': () => go('set'),

    'new-set': () => {
      state.editor = newEditor();
      go('editor');
    },
    'import-pdf': () => $('#pdfInput').click(),

    'edit-set': () => {
      const s = getSet(state.setId);
      state.editor = newEditor({
        id: s.id,
        name: s.name,
        langA: s.langA,
        langB: s.langB,
        cards: s.cards.map((c) => Object.assign({}, c))
      });
      go('editor');
    },

    'delete-set': async () => {
      const s = getSet(state.setId);
      const ok = await confirmDialog('Lernset löschen?', '„' + s.name + '“ mit allen Vokabeln und dem Lernfortschritt wird endgültig gelöscht.', 'Löschen', true);
      if (!ok) return;
      state.data.sets = state.data.sets.filter((x) => x.id !== s.id);
      persist();
      toast('Lernset gelöscht', 'success');
      go('home');
    },

    'reset-progress': async () => {
      const s = getSet(state.setId);
      const ok = await confirmDialog('Fortschritt zurücksetzen?', 'Alle Lernstufen und Statistiken dieses Sets werden auf Null gesetzt. Die Vokabeln bleiben erhalten.', 'Zurücksetzen', true);
      if (!ok) return;
      s.cards.forEach((c) => {
        c.level = 0;
        c.correct = 0;
        c.wrong = 0;
        c.last = 0;
      });
      persist();
      toast('Fortschritt zurückgesetzt', 'success');
      render();
    },

    'add-row': () => {
      state.editor.cards.push(newCard('', ''));
      refreshRows();
      const inputs = $$('#rows input[data-field="front"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    },
    'del-row': (el) => {
      state.editor.cards.splice(Number(el.dataset.idx), 1);
      refreshRows();
    },
    'swap-cols': () => {
      const ed = state.editor;
      ed.cards.forEach((c) => {
        const t = c.front;
        c.front = c.back;
        c.back = t;
      });
      const l = ed.langA;
      ed.langA = ed.langB;
      ed.langB = l;
      render();
    },
    'bulk-add': () => {
      const ta = $('#bulk');
      let n = 0;
      ta.value.split(/\r?\n/).forEach((line) => {
        const t = line.trim();
        if (!t) return;
        const pair = PdfImport.splitLine(t);
        if (pair) {
          state.editor.cards.push(newCard(pair[0], pair[1]));
          n++;
        }
      });
      if (!n) {
        toast('Keine Paare erkannt. Format: Wort - Übersetzung (eine pro Zeile).', 'error');
        return;
      }
      ta.value = '';
      refreshRows();
      toast(n + ' Vokabeln hinzugefügt', 'success');
    },
    'cancel-edit': () => {
      const id = state.editor && state.editor.id;
      state.editor = null;
      if (id && getSet(id)) go('set', { setId: id });
      else go('home');
    },
    'save-set': () => {
      const ed = state.editor;
      const cards = ed.cards
        .map((c) => Object.assign({}, c, { front: c.front.trim(), back: c.back.trim() }))
        .filter((c) => c.front && c.back);
      if (!cards.length) {
        toast('Bitte mindestens eine vollständige Vokabel (beide Seiten) eintragen.', 'error');
        return;
      }
      const name = ed.name.trim() || 'Unbenanntes Lernset';
      const langA = ed.langA.trim() || 'Sprache A';
      const langB = ed.langB.trim() || 'Sprache B';
      let target = ed.id ? getSet(ed.id) : null;
      if (target) {
        Object.assign(target, { name, langA, langB, cards });
      } else {
        target = { id: uid(), name, langA, langB, created: Date.now(), cards };
        state.data.sets.push(target);
      }
      persist();
      state.editor = null;
      toast('Lernset gespeichert', 'success');
      go('set', { setId: target.id });
    },

    'start-cards': () => startCards(),
    'start-quiz': () => startQuiz(),
    'start-learn': () => startLearn(),
    'quit-session': () => {
      state.session = null;
      go('set');
    },

    flip: () => toggleFlip(),
    'judge-yes': () => judgeCard(true),
    'judge-no': () => judgeCard(false),

    choose: (el) => chooseOption(Number(el.dataset.i)),
    'quiz-next': () => quizNext(),

    'learn-check': () => submitLearn(false),
    'learn-skip': () => submitLearn(true),
    'learn-next': () => nextLearn(),
    'learn-override': () => {
      const s = state.session;
      if (!s || s.phase !== 'feedback') return;
      s.ok = true;
      s.verdict = 'override';
      render();
    },

    restart: () => {
      const r = state.result;
      state.setId = r.setId;
      if (r.type === 'cards') startCards();
      else if (r.type === 'quiz') startQuiz();
      else startLearn();
    },
    'retry-missed': () => {
      const r = state.result;
      state.setId = r.setId;
      const items = shuffle(uniqItems(r.missed));
      if (r.type === 'cards') startCards(items);
      else if (r.type === 'quiz') startQuiz(items);
    }
  };

  /* =====================================================================
     Events
     ===================================================================== */
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      go(nav.dataset.nav);
      return;
    }
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.action];
    if (fn) fn(el, e);
  });

  document.addEventListener('input', (e) => {
    const t = e.target;
    const field = t && t.dataset ? t.dataset.field : null;
    if (!field) return;
    if (state.view === 'editor' && state.editor) {
      if (field === 'pdfMode') {
        reparsePdf(t.value);
        return;
      }
      if (t.dataset.idx !== undefined) {
        const card = state.editor.cards[Number(t.dataset.idx)];
        if (card) card[field] = t.value;
      } else {
        state.editor[field] = t.value;
      }
    } else if (field === 'dir') {
      state.dir = t.value;
    }
  });

  document.addEventListener('keydown', (e) => {
    if ($('#modal-root').children.length) return;
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    const s = state.session;

    if (state.view === 'learn' && s) {
      if (e.key === 'Enter') {
        if (s.phase === 'ask' && e.target.id === 'answerInput') {
          e.preventDefault();
          submitLearn(false);
        } else if (s.phase === 'feedback') {
          e.preventDefault();
          nextLearn();
        }
      }
      return;
    }

    if (typing) return;
    if (tag === 'button' && (e.key === ' ' || e.key === 'Enter')) return;

    if (state.view === 'cards' && s) {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        toggleFlip();
      } else if (e.key === 'ArrowRight' && s.flipped) {
        judgeCard(true);
      } else if (e.key === 'ArrowLeft' && s.flipped) {
        judgeCard(false);
      }
    } else if (state.view === 'quiz' && s) {
      if (/^[1-4]$/.test(e.key) && !s.answered) {
        chooseOption(Number(e.key) - 1);
      } else if ((e.key === 'Enter' || e.key === ' ') && s.answered) {
        e.preventDefault();
        quizNext();
      }
    } else if (e.key === 'Enter' && e.target.getAttribute && e.target.getAttribute('role') === 'button') {
      e.target.click();
    }
  });

  $('#pdfInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) importPdfFile(file);
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    const types = e.dataTransfer && e.dataTransfer.types ? Array.from(e.dataTransfer.types) : [];
    if (types.includes('Files')) $('#dropHint').hidden = false;
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) $('#dropHint').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    $('#dropHint').hidden = true;
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) importPdfFile(file);
  });

  /* =====================================================================
     Start
     ===================================================================== */
  async function init() {
    try {
      state.data = normalizeData(await Store.load());
    } catch (err) {
      console.error(err);
      toast('Daten konnten nicht geladen werden.', 'error');
      state.data = normalizeData(null);
    }
    render();
  }

  init();
})();