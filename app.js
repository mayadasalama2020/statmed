'use strict';
/* StatMed — clinical research data analysis, entirely in the browser.
   No data is uploaded anywhere. Statistics: stats.js (window.StatMedStats). */
const S = window.StatMedStats;
const VERSION = '1.5.0';
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isMissing = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (typeof v === 'number' && Number.isNaN(v));
const toNum = (v) => { if (isMissing(v)) return null; const n = typeof v === 'number' ? v : Number(String(v).trim().replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const fmt = (x, d = 3) => (x === null || x === undefined || !Number.isFinite(x)) ? '—' : Number(x).toFixed(d);
const fmtCI = (ci, d = 3) => ci ? `${fmt(ci[0], d)} to ${fmt(ci[1], d)}` : '—';
const fmtP = (p) => esc(S.formatP(p));
const pText = (p) => { const s = S.formatP(p); return s === '—' ? 'p —' : (s.charAt(0) === '<' ? 'p ' + s : 'p = ' + s); };

const state = {
  fileName: '', sheetName: '', sheets: {}, headers: [], rawRows: [],
  varTypes: {}, cleanedRows: null, cleanLog: [], analyses: [],
  quest: null, sampleSize: null, charts: [], table1Group: '', sha256: '', rowsBefore: 0,
  cleanOptions: { duplicates: 'remove', missing: 'leave', extractUnits: false, clinicalChecks: true },
  audit: [], sessionStart: Date.now(), clinicalWarnings: [], clinicalDisabled: {}, clinicalOverrides: {},
  study: {}, suggestedPlan: null, planApproved: false,
  reporting: { guideline: '', checked: {} },
};
const TYPE_LABELS = {
  identifier: 'identifier — معرّف (يُستبعد)', numeric: 'numeric — رقمي',
  categorical: 'categorical — فئوي', binary: 'binary — ثنائي',
  ordinal: 'ordinal — ترتيبي', date: 'date — تاريخ', ignore: 'ignore — تجاهل',
};
const analysable = () => state.headers.filter((h) => !['identifier', 'ignore'].includes(state.varTypes[h]));
const colsOfType = (types) => state.headers.filter((h) => types.includes(state.varTypes[h]));
const rows = () => state.cleanedRows || state.rawRows;
const colValues = (col, data) => (data || rows()).map((r) => r[col]);
const numericValues = (col, data) => colValues(col, data).map(toNum).filter((v) => v !== null);
function distinctValues(col, data) {
  const seen = [];
  for (const v of colValues(col, data)) if (!isMissing(v) && !seen.some((x) => String(x) === String(v))) seen.push(v);
  return seen.sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}
function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function showError(id, msg) { const el = $(id); el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
/* Audit trail: actions and choices only — never raw data values. */
function audit(event, details) {
  state.audit.push({
    at: new Date().toISOString(),
    elapsedSeconds: Math.round((Date.now() - state.sessionStart) / 100) / 10,
    event,
    details: details || {},
  });
}

/* ---------- CSV parsing (internal, no dependency) ---------- */
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.indexOf('\n') > -1 ? text.indexOf('\n') : text.length);
  const delim = [';', '\t', ','].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const out = []; let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) out.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) out.push(row);
  return out;
}
function arrayToObjects(matrix) {
  if (!matrix.length) return { headers: [], rows: [] };
  const headers = matrix[0].map((h, i) => {
    let name = String(h == null ? '' : h).trim() || ('column_' + (i + 1));
    return name;
  });
  // de-duplicate header names transparently
  const counts = {};
  const uniqHeaders = headers.map((h) => { counts[h] = (counts[h] || 0) + 1; return counts[h] > 1 ? h + '_' + counts[h] : h; });
  const dataRows = matrix.slice(1).map((r) => {
    const o = {};
    uniqHeaders.forEach((h, i) => { const v = r[i]; o[h] = (v === undefined || v === '') ? null : (typeof v === 'string' ? v.trim() : v); });
    return o;
  });
  return { headers: uniqHeaders, rows: dataRows };
}

/* ---------- File loading ---------- */
async function sha256Hex(buffer) {
  try {
    const hash = await crypto.subtle.digest('SHA-256', buffer);
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) { return ''; }
}
let sheetJsPromise = null;
function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!sheetJsPromise) {
    sheetJsPromise = new Promise((resolve, reject) => {
      const load = (src, fallback) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => resolve(window.XLSX);
        s.onerror = () => {
          if (fallback) load(fallback, null);
          else reject(new Error('تعذّر تحميل مكتبة قراءة Excel المحلية. تأكدي أن مجلد vendor موجود بجانب التطبيق، أو احفظي الملف CSV وحاولي مجددًا.'));
        };
        document.head.appendChild(s);
      };
      // Project folder: vendored SheetJS 0.20.3 works offline. The official
      // CDN fallback only helps the single-file review HTML.
      load('vendor/xlsx.full.min.js',
        'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');
    });
  }
  return sheetJsPromise;
}
async function handleFile(file) {
  showError('uploadError', '');
  try {
    const buffer = await file.arrayBuffer();
    state.sha256 = await sha256Hex(buffer);
    state.fileName = file.name;
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext === 'csv') {
      const text = new TextDecoder('utf-8').decode(buffer);
      state.sheets = { CSV: arrayToObjects(parseCSV(text)) };
      state.sheetName = 'CSV';
    } else if (ext === 'xlsx' || ext === 'xls') {
      const XLSX = await loadSheetJS();
      const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
      state.sheets = {};
      for (const name of wb.SheetNames) {
        const matrix = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
        state.sheets[name] = arrayToObjects(matrix.map((r) => r.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v))));
      }
      state.sheetName = wb.SheetNames[0]; // shown in selector; user can change — never silent
    } else {
      throw new Error('صيغة غير مدعومة. ارفعي ملف .xlsx أو .xls أو .csv');
    }
    audit('file_uploaded', { fileName: state.fileName, sheet: state.sheetName, sheets: Object.keys(state.sheets).length });
    setupSheetSelector();
    loadSheet(state.sheetName);
  } catch (err) {
    showError('uploadError', err.message || String(err));
  }
}
function setupSheetSelector() {
  const names = Object.keys(state.sheets);
  const label = $('sheetLabel'), sel = $('sheetSelect');
  label.classList.toggle('hidden', names.length < 2);
  sel.innerHTML = names.map((n) => `<option value="${esc(n)}">${esc(n)} (${state.sheets[n].rows.length} صف)</option>`).join('');
  sel.value = state.sheetName;
}
function loadSheet(name) {
  state.sheetName = name;
  const sheet = state.sheets[name];
  state.headers = sheet.headers;
  state.rawRows = sheet.rows;
  state.rowsBefore = sheet.rows.length;
  state.cleanedRows = null; state.cleanLog = []; state.analyses = []; state.quest = null; state.charts = []; state.table1Group = '';
  $('resultsBox').innerHTML = ''; $('descBox').innerHTML = ''; $('table1Box').innerHTML = '';
  $('questBox').innerHTML = ''; $('chartBox').innerHTML = ''; $('cleanLogBox').classList.add('hidden');
  detectTypes();
  audit('sheet_selected', { sheet: name, rows: state.rawRows.length, columns: state.headers.length });
  renderFileInfo(); renderVars(); populateStudyMapping();
  ['step-vars', 'step-clean'].forEach((id) => $(id).classList.remove('hidden'));
  ['step-desc', 'step-analysis', 'step-questionnaire', 'step-reporting', 'step-export'].forEach((id) => $(id).classList.add('hidden'));
}
function renderFileInfo() {
  $('fileInfo').classList.remove('hidden');
  $('fileSummary').textContent = `${state.fileName} — الشيت: ${state.sheetName} — ${state.rawRows.length} صف × ${state.headers.length} عمود` +
    (state.sha256 ? ` — SHA-256: ${state.sha256.slice(0, 16)}…` : '');
  const head = '<tr>' + state.headers.map((h) => `<th>${esc(h)}</th>`).join('') + '</tr>';
  const body = state.rawRows.slice(0, 8).map((r) =>
    '<tr>' + state.headers.map((h) => `<td>${esc(isMissing(r[h]) ? '' : r[h])}</td>`).join('') + '</tr>').join('');
  $('previewTable').innerHTML = head + body;
  $('previewNote').textContent = state.rawRows.length > 8 ? `معاينة أول 8 صفوف من ${state.rawRows.length}.` : '';
}

/* ---------- Variable type detection ---------- */
function detectTypes() {
  state.varTypes = {};
  for (const h of state.headers) {
    const vals = colValues(h, state.rawRows).filter((v) => !isMissing(v));
    const distinct = distinctValues(h, state.rawRows);
    const allNumeric = vals.length > 0 && vals.every((v) => toNum(v) !== null);
    const mostlyNumericWithUnits = vals.length > 0 && S.extractUnitNumber &&
      vals.filter((v) => toNum(v) !== null || S.extractUnitNumber(v).value !== null).length / vals.length >= 0.8;
    const name = h.toLowerCase();
    if (/(^|_)(id|serial|code|record|patient_no|mrn|index)($|_)/.test(name) || name === 'id') state.varTypes[h] = 'identifier';
    else if (allNumeric && distinct.length === 2 && distinct.every((v) => [0, 1].includes(toNum(v)))) state.varTypes[h] = 'binary';
    else if ((allNumeric || mostlyNumericWithUnits) && distinct.length > 8) state.varTypes[h] = 'numeric';
    else if (allNumeric && distinct.length === vals.length && vals.length > 20) state.varTypes[h] = 'identifier';
    else if (!allNumeric && vals.length && vals.every((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v)))) state.varTypes[h] = 'date';
    else if (!allNumeric && distinct.length === 2) state.varTypes[h] = 'binary';
    else if (allNumeric || mostlyNumericWithUnits) state.varTypes[h] = 'numeric';
    else state.varTypes[h] = 'categorical';
  }
}
function renderVars() {
  const tbody = $('varsTable').querySelector('tbody');
  tbody.innerHTML = state.headers.map((h) => {
    const vals = colValues(h, state.rawRows);
    const missing = vals.filter(isMissing).length;
    const examples = distinctValues(h, state.rawRows).slice(0, 4).join('، ');
    const options = Object.entries(TYPE_LABELS).map(([v, label]) =>
      `<option value="${v}" ${state.varTypes[h] === v ? 'selected' : ''}>${label}</option>`).join('');
    return `<tr><td><strong>${esc(h)}</strong></td><td>${esc(examples)}</td>
      <td class="num-cell">${missing} / ${vals.length}</td>
      <td><select data-var="${esc(h)}" class="var-type">${options}</select></td></tr>`;
  }).join('');
  tbody.querySelectorAll('.var-type').forEach((sel) => {
    sel.addEventListener('change', () => { state.varTypes[sel.dataset.var] = sel.value; audit('variable_type_changed', { column: sel.dataset.var, type: sel.value }); populateStudyMapping(); });
  });
}

/* ---------- Cleaning ---------- */
function applyCleaning() {
  const dupOpt = document.querySelector('input[name="dupOpt"]:checked').value;
  const missOpt = document.querySelector('input[name="missOpt"]:checked').value;
  const extractUnits = $('extractUnitsOpt') ? $('extractUnitsOpt').checked : false;
  const clinicalChecks = $('clinicalChecksOpt') ? $('clinicalChecksOpt').checked : true;
  state.cleanOptions = { duplicates: dupOpt, missing: missOpt, extractUnits, clinicalChecks };
  const log = [];
  let data = state.rawRows.map((r) => ({ ...r }));
  const before = data.length;
  log.push(`بدأ التنظيف من ${before} صف و${state.headers.length} عمود (الملف: ${state.fileName}، الشيت: ${state.sheetName}).`);

  // trim text + convert numeric-looking text in numeric/binary/ordinal columns
  let trimmed = 0, converted = 0, unitExtracted = 0; const unitExamples = [];
  for (const r of data) for (const h of state.headers) {
    if (typeof r[h] === 'string') {
      const t = r[h].trim();
      if (t !== r[h]) trimmed++;
      r[h] = t === '' ? null : t;
    }
    if (['numeric', 'binary', 'ordinal'].includes(state.varTypes[h]) && typeof r[h] === 'string' && toNum(r[h]) !== null) {
      r[h] = toNum(r[h]); converted++;
    } else if (extractUnits && ['numeric', 'ordinal'].includes(state.varTypes[h]) && typeof r[h] === 'string' && S.extractUnitNumber) {
      const ex = S.extractUnitNumber(r[h]);
      if (ex && ex.changed && ex.value !== null) {
        if (unitExamples.length < 3) unitExamples.push(`${h}: "${r[h]}" ← ${ex.value}`);
        r[h] = ex.value; unitExtracted++;
      }
    }
  }
  log.push(`توحيد النصوص: أزيلت مسافات زائدة من ${trimmed} خلية، وحُوّلت ${converted} قيمة رقمية مكتوبة كنص إلى أرقام.`);
  if (extractUnits) log.push(unitExtracted
    ? `استخراج الوحدات باختيار المستخدم: حُوّلت ${unitExtracted} خلية فيها رقم ووحدة إلى رقم فقط. أمثلة قبل/بعد: ${unitExamples.join('؛ ')}. لم تُحوَّل التواريخ أو النطاقات أو الأكواد الغامضة.`
    : 'استخراج الوحدات مفعّل، ولم توجد قيم رقم+وحدة قابلة للتحويل الآمن.');

  const emptyRows = data.filter((r) => state.headers.every((h) => isMissing(r[h]))).length;
  data = data.filter((r) => !state.headers.every((h) => isMissing(r[h])));
  log.push(emptyRows ? `حُذف ${emptyRows} صف فارغ تمامًا.` : 'لا صفوف فارغة تمامًا.');

  const emptyCols = state.headers.filter((h) => data.every((r) => isMissing(r[h])));
  if (emptyCols.length) log.push(`أعمدة فارغة تمامًا (تُستبعد من التحليل): ${emptyCols.join('، ')}.`);
  emptyCols.forEach((h) => { if (state.varTypes[h] !== 'identifier') state.varTypes[h] = 'ignore'; });

  // duplicates (exact, all columns)
  const seen = new Set(); let dupCount = 0;
  const deduped = [];
  for (const r of data) {
    const key = state.headers.map((h) => String(r[h] == null ? '' : r[h])).join('\u0001');
    if (seen.has(key)) { dupCount++; if (dupOpt === 'keep') deduped.push(r); }
    else { seen.add(key); deduped.push(r); }
  }
  data = deduped;
  log.push(dupCount === 0 ? 'لا صفوف مكررة تمامًا.'
    : dupOpt === 'remove' ? `وُجد ${dupCount} صف مكرر تمامًا وحُذف باختيار المستخدم.`
    : `وُجد ${dupCount} صف مكرر تمامًا وأُبقي باختيار المستخدم.`);

  // missing values
  const missByCol = {};
  for (const h of analysable()) {
    const m = data.filter((r) => isMissing(r[h])).length;
    if (m) missByCol[h] = m;
  }
  const missSummary = Object.entries(missByCol).map(([h, m]) => `${h}: ${m}`).join('، ') || 'لا قيم مفقودة في الأعمدة القابلة للتحليل';
  if (missOpt === 'leave') {
    log.push(`القيم المفقودة تُركت كما هي (${missSummary}). كل تحليل يذكر n المستخدم فعليًا.`);
  } else if (missOpt === 'drop') {
    const cols = analysable();
    const n0 = data.length;
    data = data.filter((r) => cols.every((h) => !isMissing(r[h])));
    log.push(`حُذف ${n0 - data.length} صف به قيمة مفقودة (${missSummary}).`);
  } else {
    for (const h of analysable()) {
      if (!missByCol[h]) continue;
      let fill;
      if (['numeric', 'ordinal'].includes(state.varTypes[h])) {
        const vals = numericValues(h, data);
        fill = missOpt === 'median' ? S.median(vals) : S.mean(vals);
      } else {
        const freq = S.frequencies(colValues(h, data).filter((v) => !isMissing(v)));
        fill = freq.length ? freq[0].value : null;
      }
      data.forEach((r) => { if (isMissing(r[h])) r[h] = fill; });
      log.push(`عُوّضت ${missByCol[h]} قيمة مفقودة في ${h} بـ ${fill} (${missOpt === 'median' ? 'الوسيط/المنوال' : 'المتوسط/المنوال'}).`);
    }
    if (!Object.keys(missByCol).length) log.push('لا قيم مفقودة تحتاج تعويضًا.');
  }
  log.push(`النتيجة: ${data.length} صف جاهز للتحليل (قبل التنظيف: ${before}).`);
  state.cleanedRows = data;
  state.cleanLog = log;
  runClinicalChecks();
  audit('cleaning_applied', { options: state.cleanOptions, rowsBefore: before, rowsAfter: data.length,
    clinicalWarnings: state.clinicalWarnings.reduce((a, w) => a + w.outOfRangeCount, 0) });
  $('cleanLogBox').classList.remove('hidden');
  $('cleanLogList').innerHTML = log.map((l) => `<li>${esc(l)}</li>`).join('');
  renderVars();
  renderDescriptives();
  setupAnalysisUI(); setupQuestionnaireUI(); setupChartUI(); setupTable1UI();
  ['step-desc', 'step-analysis', 'step-questionnaire', 'step-reporting', 'step-export'].forEach((id) => $(id).classList.remove('hidden'));
  $('step-desc').scrollIntoView({ behavior: 'smooth' });
}


/* ---------- Clinical plausibility (warnings only, never edits data) ---------- */
function runClinicalChecks() {
  state.clinicalWarnings = [];
  if (!state.cleanOptions.clinicalChecks || !S.checkClinicalPlausibility) { renderClinicalBox(); return; }
  for (const h of colsOfType(['numeric', 'ordinal'])) {
    const ov = state.clinicalOverrides[h] || {};
    const res = S.checkClinicalPlausibility(h, colValues(h, rows()), {
      enabled: !state.clinicalDisabled[h],
      minOverride: ov.min, maxOverride: ov.max, maxExamples: 5,
    });
    if (res && res.outOfRangeCount > 0) state.clinicalWarnings.push(res);
  }
  renderClinicalBox();
}
function renderClinicalBox() {
  const box = $('clinicalBox');
  if (!box) return;
  if (!state.cleanOptions.clinicalChecks) {
    box.innerHTML = '<p class="hint small">فحص المعقولية الإكلينيكية معطّل باختيار المستخدم.</p>'; return;
  }
  if (!state.clinicalWarnings.length) {
    box.innerHTML = '<p class="hint small">✅ فحص المعقولية الإكلينيكية: لا قيم خارج النطاقات الواسعة للمتغيرات المتعرف عليها. هذا لا يثبت صحة البيانات.</p>'; return;
  }
  box.innerHTML = '<h3>تنبيهات جودة بيانات إكلينيكية · Clinical plausibility warnings</h3>' +
    '<p class="hint small">قيم خارج نطاق واسع معقول؛ راجعي الوحدة والفئة العمرية وخطأ الإدخال. لم يُحذف أو يُعدَّل أي شيء تلقائيًا.</p>' +
    state.clinicalWarnings.map((w) => `<div class="result"><strong>${esc(w.column)}</strong> (${esc(w.label)}): ${w.outOfRangeCount} من ${w.n} خارج ${fmt(w.min)}–${fmt(w.max)} ${esc(w.unit || '')}
      (أقل: ${w.belowCount}، أعلى: ${w.aboveCount}). أمثلة صفوف: ${w.examples.map((e) => `صف ${e.rowIndex + 1}=${esc(e.value)}`).join('، ')}
      <div class="row gap wrap-row">
        <label>الحد الأدنى <input type="number" step="any" class="num clinical-min" data-col="${esc(w.column)}" value="${w.min}"></label>
        <label>الحد الأعلى <input type="number" step="any" class="num clinical-max" data-col="${esc(w.column)}" value="${w.max}"></label>
        <button type="button" class="btn btn-ghost clinical-apply" data-col="${esc(w.column)}">تطبيق النطاق المعدّل</button>
        <button type="button" class="btn btn-ghost clinical-disable" data-col="${esc(w.column)}">تعطيل لهذا العمود</button>
      </div></div>`).join('');
  box.querySelectorAll('.clinical-disable').forEach((b) => b.addEventListener('click', () => {
    state.clinicalDisabled[b.dataset.col] = true;
    audit('clinical_check_disabled', { column: b.dataset.col });
    runClinicalChecks();
  }));
  box.querySelectorAll('.clinical-apply').forEach((b) => b.addEventListener('click', () => {
    const col = b.dataset.col;
    const min = Number(box.querySelector(`.clinical-min[data-col="${CSS.escape(col)}"]`).value);
    const max = Number(box.querySelector(`.clinical-max[data-col="${CSS.escape(col)}"]`).value);
    if (!(min < max)) return;
    state.clinicalOverrides[col] = { min, max };
    audit('clinical_range_adjusted', { column: col, min, max });
    runClinicalChecks();
  }));
}

/* ---------- Descriptives & Table 1 ---------- */
function numericDescRows(data) {
  return colsOfType(['numeric', 'ordinal']).map((h) => ({ col: h, d: S.describeNumeric(colValues(h, data).map(toNum)) }));
}
function categoricalDesc(data) {
  return colsOfType(['categorical', 'binary']).map((h) => {
    const vals = colValues(h, data);
    return { col: h, missing: vals.filter(isMissing).length, freq: S.frequencies(vals.filter((v) => !isMissing(v))) };
  });
}
function descriptivesHTML(data) {
  const num = numericDescRows(data), cat = categoricalDesc(data);
  let html = '';
  if (num.length) {
    html += `<h3>متغيرات رقمية · Numeric variables</h3><div class="table-scroll"><table class="table">
      <thead><tr><th>المتغير</th><th>n</th><th>مفقود</th><th>Mean (SD)</th><th>Median [Q1–Q3]</th><th>Min–Max</th><th>95% CI للمتوسط</th><th>Skewness</th></tr></thead><tbody>` +
      num.map(({ col, d }) => `<tr><td><strong>${esc(col)}</strong></td><td class="num-cell">${d.n}</td><td class="num-cell">${d.missing}</td>
        <td class="num-cell">${fmt(d.mean)} (${fmt(d.sd)})</td><td class="num-cell">${fmt(d.median)} [${fmt(d.q1)}–${fmt(d.q3)}]</td>
        <td class="num-cell">${fmt(d.min)}–${fmt(d.max)}</td><td class="num-cell">${fmtCI(d.ci95)}</td><td class="num-cell">${fmt(d.skewness)}</td></tr>`).join('') +
      '</tbody></table></div><p class="hint small">SD هو الانحراف المعياري للعينة (n−1) في كل مكان: الواجهة والتقرير وسكربت R.</p>';
  }
  for (const c of cat) {
    html += `<h3>${esc(c.col)} <span class="en">(مفقود: ${c.missing})</span></h3><div class="table-scroll"><table class="table">
      <thead><tr><th>القيمة</th><th>n</th><th>%</th></tr></thead><tbody>` +
      c.freq.map((f) => `<tr><td>${esc(f.value)}</td><td class="num-cell">${f.n}</td><td class="num-cell">${fmt(f.percent, 1)}%</td></tr>`).join('') +
      '</tbody></table></div>';
  }
  if (!num.length && !cat.length) html = '<p class="warn">لا متغيرات قابلة للوصف. راجعي تعريف المتغيرات في الخطوة 2.</p>';
  return html;
}
function renderDescriptives() { $('descBox').innerHTML = descriptivesHTML(rows()); }
function setupTable1UI() {
  const sel = $('table1Group');
  const groups = colsOfType(['categorical', 'binary']);
  sel.innerHTML = '<option value="">— بدون تجميع (إجمالي فقط) —</option>' +
    groups.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
}
function table1HTML(groupCol) {
  const data = rows();
  const levels = groupCol ? distinctValues(groupCol, data) : [];
  const subsets = [{ label: `الإجمالي (n=${data.length})`, data },
    ...levels.map((lv) => ({ label: `${lv} (n=${data.filter((r) => String(r[groupCol]) === String(lv)).length})`,
      data: data.filter((r) => String(r[groupCol]) === String(lv)) }))];
  let html = '<div class="table-scroll"><table class="table"><thead><tr><th>المتغير</th>' +
    subsets.map((s) => `<th>${esc(s.label)}</th>`).join('') + '</tr></thead><tbody>';
  for (const h of analysable()) {
    if (h === groupCol) continue;
    if (['numeric', 'ordinal'].includes(state.varTypes[h])) {
      html += `<tr><td><strong>${esc(h)}</strong><br><span class="en">mean (SD); median [IQR]</span></td>` +
        subsets.map((s) => { const d = S.describeNumeric(colValues(h, s.data).map(toNum));
          return `<td class="num-cell">${fmt(d.mean)} (${fmt(d.sd)}); ${fmt(d.median)} [${fmt(d.q1)}–${fmt(d.q3)}]<br><span class="en">n=${d.n}</span></td>`; }).join('') + '</tr>';
    } else if (['categorical', 'binary'].includes(state.varTypes[h])) {
      const vals = distinctValues(h, data);
      html += `<tr><td><strong>${esc(h)}</strong></td>` + subsets.map(() => '<td></td>').join('') + '</tr>';
      for (const v of vals) {
        html += `<tr><td>&nbsp;&nbsp;${esc(v)}</td>` + subsets.map((s) => {
          const valsS = colValues(h, s.data).filter((x) => !isMissing(x));
          const n = valsS.filter((x) => String(x) === String(v)).length;
          return `<td class="num-cell">${n} (${valsS.length ? fmt(100 * n / valsS.length, 1) : '—'}%)</td>`;
        }).join('') + '</tr>';
      }
    }
  }
  return html + '</tbody></table></div>';
}

/* ---------- Charts (inline SVG, colour + journal B/W) ---------- */
let currentChartSVG = '';
const CHART_PALETTES = {
  color: ['#0b5563', '#d97706', '#2563eb', '#15803d', '#9333ea', '#dc2626', '#0891b2', '#65a30d'],
  bw: ['#111111', '#555555', '#888888', '#bbbbbb', '#333333', '#777777', '#aaaaaa', '#dddddd'],
};
const chartPalette = (name) => CHART_PALETTES[name] || CHART_PALETTES.color;
function setupChartUI() {
  const cols = analysable();
  $('chartVar').innerHTML = cols.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
  if ($('chartGroup')) $('chartGroup').innerHTML = '<option value="">— لا شيء —</option>' +
    cols.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
}
function chartFrame(title, xLabel, yLabel, body, legendItems, paletteName) {
  const W = 760, H = 460, pad = 68;
  const legend = (legendItems || []).map((item, i) => {
    const x = pad + (i % 4) * 165, y = H - 38 + Math.floor(i / 4) * 20;
    const dash = paletteName === 'bw' && i % 2 ? ' stroke-dasharray="6 4"' : '';
    return `<line x1="${x}" y1="${y - 4}" x2="${x + 24}" y2="${y - 4}" stroke="${item.color}" stroke-width="4"${dash}/>` +
      `<text x="${x + 30}" y="${y}" font-size="12.5">${esc(String(item.label).slice(0, 30))}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Tahoma, sans-serif" role="img" aria-label="${esc(title)}">
    <rect width="${W}" height="${H}" fill="#ffffff"/>
    <text x="${W / 2}" y="30" text-anchor="middle" font-size="18" font-weight="bold" fill="#083f49">${esc(title)}</text>
    <line x1="${pad}" y1="${H - 78}" x2="${W - 28}" y2="${H - 78}" stroke="#5a6d70"/>
    <line x1="${pad}" y1="52" x2="${pad}" y2="${H - 78}" stroke="#5a6d70"/>
    <text x="${W / 2}" y="${H - 54}" text-anchor="middle" font-size="13.5">${esc(xLabel || '')}</text>
    <text x="20" y="${H / 2}" text-anchor="middle" font-size="13.5" transform="rotate(-90 20 ${H / 2})">${esc(yLabel || '')}</text>
    ${body}${legend}</svg>`;
}
function axisTicks(min, max, count) {
  if (min === max) { min -= 1; max += 1; }
  return Array.from({ length: count + 1 }, (_, i) => min + (max - min) * i / count);
}
function barChartSVG(title, labels, values, paletteName, yLabel) {
  const W = 760, H = 460, pad = 68, plotH = H - 130, max = Math.max(...values, 1);
  const colors = chartPalette(paletteName);
  const bw = (W - pad - 28) / Math.max(1, labels.length);
  let body = '';
  axisTicks(0, max, 4).forEach((v) => {
    const y = H - 78 - plotH * v / max;
    body += `<line x1="${pad}" y1="${y}" x2="${W - 28}" y2="${y}" stroke="#e3ebec"/>` +
      `<text x="${pad - 8}" y="${y + 4}" text-anchor="end" font-size="12">${fmt(v, v < 10 ? 1 : 0)}</text>`;
  });
  labels.forEach((lab, i) => {
    const h = plotH * values[i] / max;
    const x = pad + i * bw + bw * 0.16, y = H - 78 - h;
    body += `<rect x="${x}" y="${y}" width="${bw * 0.68}" height="${h}" fill="${colors[i % colors.length]}" stroke="#333" stroke-width="${paletteName === 'bw' ? 0.7 : 0}" rx="3"/>` +
      `<text x="${x + bw * 0.34}" y="${y - 6}" text-anchor="middle" font-size="12.5">${fmt(values[i], Number.isInteger(values[i]) ? 0 : 1)}</text>` +
      `<text x="${x + bw * 0.34}" y="${H - 58}" text-anchor="middle" font-size="12">${esc(String(lab).slice(0, 16))}</text>`;
  });
  return chartFrame(title, '', yLabel || 'العدد · Count', body, [], paletteName);
}
function groupedBarSVG(title, categories, series, paletteName) {
  const W = 760, H = 460, pad = 68, plotH = H - 130;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const colors = chartPalette(paletteName);
  const groupW = (W - pad - 28) / Math.max(1, categories.length);
  const bw = groupW * 0.78 / Math.max(1, series.length);
  let body = '';
  axisTicks(0, max, 4).forEach((v) => {
    const y = H - 78 - plotH * v / max;
    body += `<line x1="${pad}" y1="${y}" x2="${W - 28}" y2="${y}" stroke="#e3ebec"/>` +
      `<text x="${pad - 8}" y="${y + 4}" text-anchor="end" font-size="12">${fmt(v, 0)}</text>`;
  });
  categories.forEach((cat, i) => {
    series.forEach((s, j) => {
      const h = plotH * s.values[i] / max;
      const x = pad + i * groupW + groupW * 0.11 + j * bw;
      body += `<rect x="${x}" y="${H - 78 - h}" width="${bw * 0.88}" height="${h}" fill="${colors[j % colors.length]}" stroke="#333" stroke-width="${paletteName === 'bw' ? 0.7 : 0}"/>` +
        `<text x="${x + bw * 0.44}" y="${H - 84 - h}" text-anchor="middle" font-size="11">${s.values[i]}</text>`;
    });
    body += `<text x="${pad + i * groupW + groupW / 2}" y="${H - 58}" text-anchor="middle" font-size="12">${esc(String(cat).slice(0, 16))}</text>`;
  });
  return chartFrame(title, '', 'العدد · Count', body,
    series.map((s, i) => ({ label: s.label, color: colors[i % colors.length] })), paletteName);
}
function boxplotSVG(title, groups, yLabel, paletteName) {
  const W = 760, H = 460, pad = 68, plotH = H - 130;
  const all = groups.flatMap((g) => g.values);
  let min = Math.min(...all), max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const colors = chartPalette(paletteName);
  const Y = (v) => H - 78 - plotH * (v - min) / (max - min);
  const bw = (W - pad - 28) / Math.max(1, groups.length);
  let body = '';
  axisTicks(min, max, 4).forEach((v) => {
    body += `<line x1="${pad}" y1="${Y(v)}" x2="${W - 28}" y2="${Y(v)}" stroke="#e3ebec"/>` +
      `<text x="${pad - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${fmt(v, 1)}</text>`;
  });
  groups.forEach((g, i) => {
    const d = S.describeNumeric(g.values);
    const cx = pad + i * bw + bw / 2, boxW = Math.min(110, bw * 0.52);
    const color = colors[i % colors.length];
    body += `<line x1="${cx}" y1="${Y(d.min)}" x2="${cx}" y2="${Y(d.max)}" stroke="${color}" stroke-width="2"/>` +
      `<line x1="${cx - boxW / 3}" y1="${Y(d.min)}" x2="${cx + boxW / 3}" y2="${Y(d.min)}" stroke="${color}" stroke-width="2"/>` +
      `<line x1="${cx - boxW / 3}" y1="${Y(d.max)}" x2="${cx + boxW / 3}" y2="${Y(d.max)}" stroke="${color}" stroke-width="2"/>` +
      `<rect x="${cx - boxW / 2}" y="${Y(d.q3)}" width="${boxW}" height="${Math.max(2, Y(d.q1) - Y(d.q3))}" fill="${color}" fill-opacity="${paletteName === 'bw' ? 0.22 : 0.38}" stroke="${color}" stroke-width="2"/>` +
      `<line x1="${cx - boxW / 2}" y1="${Y(d.median)}" x2="${cx + boxW / 2}" y2="${Y(d.median)}" stroke="${color}" stroke-width="3"/>` +
      `<text x="${cx}" y="${H - 58}" text-anchor="middle" font-size="12">${esc(String(g.label).slice(0, 18))} (n=${g.values.length})</text>`;
  });
  return chartFrame(title, '', yLabel, body, [], paletteName);
}
function scatterSVG(title, x, y, xLabel, yLabel, paletteName) {
  const W = 760, H = 460, pad = 68, plotW = W - pad - 28, plotH = H - 130;
  let xMin = Math.min(...x), xMax = Math.max(...x), yMin = Math.min(...y), yMax = Math.max(...y);
  if (xMin === xMax) { xMin -= 1; xMax += 1; }
  if (yMin === yMax) { yMin -= 1; yMax += 1; }
  const X = (v) => pad + plotW * (v - xMin) / (xMax - xMin);
  const Y = (v) => H - 78 - plotH * (v - yMin) / (yMax - yMin);
  const colors = chartPalette(paletteName);
  let body = '';
  axisTicks(yMin, yMax, 4).forEach((v) => {
    body += `<line x1="${pad}" y1="${Y(v)}" x2="${W - 28}" y2="${Y(v)}" stroke="#e3ebec"/>` +
      `<text x="${pad - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${fmt(v, 1)}</text>`;
  });
  axisTicks(xMin, xMax, 4).forEach((v) => {
    body += `<text x="${X(v)}" y="${H - 58}" text-anchor="middle" font-size="12">${fmt(v, 1)}</text>`;
  });
  const fit = S.linearRegression(x.map((v) => [v]), y, [xLabel]);
  const intercept = fit.coefficients[0].beta, slope = fit.coefficients[1].beta;
  body += `<line x1="${X(xMin)}" y1="${Y(intercept + slope * xMin)}" x2="${X(xMax)}" y2="${Y(intercept + slope * xMax)}" stroke="${colors[1]}" stroke-width="2.5" ${paletteName === 'bw' ? 'stroke-dasharray="7 4"' : ''}/>`;
  x.forEach((v, i) => {
    body += `<circle cx="${X(v)}" cy="${Y(y[i])}" r="4" fill="${colors[0]}" fill-opacity="0.75" stroke="#fff" stroke-width="0.7"/>`;
  });
  return chartFrame(title, xLabel, yLabel, body,
    [{ label: 'مشاهدات · Observed', color: colors[0] }, { label: 'خط انحدار · Fitted line', color: colors[1] }],
    paletteName);
}
function lineChartSVG(title, labels, series, yLabel, paletteName) {
  const W = 760, H = 460, pad = 68, plotW = W - pad - 28, plotH = H - 130;
  const all = series.flatMap((s) => s.values.filter((v) => v !== null));
  let min = Math.min(...all), max = Math.max(...all);
  if (min === max) { min -= 1; max += 1; }
  const X = (i) => pad + (labels.length === 1 ? plotW / 2 : plotW * i / (labels.length - 1));
  const Y = (v) => H - 78 - plotH * (v - min) / (max - min);
  const colors = chartPalette(paletteName);
  let body = '';
  axisTicks(min, max, 4).forEach((v) => {
    body += `<line x1="${pad}" y1="${Y(v)}" x2="${W - 28}" y2="${Y(v)}" stroke="#e3ebec"/>` +
      `<text x="${pad - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${fmt(v, 1)}</text>`;
  });
  labels.forEach((lab, i) => {
    body += `<text x="${X(i)}" y="${H - 58}" text-anchor="middle" font-size="12">${esc(String(lab).slice(0, 16))}</text>`;
  });
  series.forEach((s, si) => {
    const color = colors[si % colors.length];
    const pts = s.values.map((v, i) => v === null ? null : `${X(i)},${Y(v)}`).filter(Boolean).join(' ');
    body += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.8" ${paletteName === 'bw' && si % 2 ? 'stroke-dasharray="7 4"' : ''}/>`;
    s.values.forEach((v, i) => {
      if (v !== null) body += `<circle cx="${X(i)}" cy="${Y(v)}" r="4.5" fill="${color}" stroke="#fff"/>`;
    });
  });
  return chartFrame(title, 'القياس / الزمن · Measurement / time', yLabel, body,
    series.map((s, i) => ({ label: s.label, color: colors[i % colors.length] })), paletteName);
}
function rocSVG(roc, paletteName) {
  const colors = chartPalette(paletteName || 'color');
  const W = 760, H = 460, pad = 68, plotW = W - pad - 28, plotH = H - 130;
  const X = (v) => pad + plotW * v;
  const Y = (v) => H - 78 - plotH * v;
  let body = `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}" stroke="#999" stroke-dasharray="6 5"/>`;
  [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
    body += `<text x="${X(v)}" y="${H - 58}" text-anchor="middle" font-size="12">${v}</text>` +
      `<text x="${pad - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${v}</text>` +
      `<line x1="${pad}" y1="${Y(v)}" x2="${W - 28}" y2="${Y(v)}" stroke="#e3ebec"/>`;
  });
  body += `<polyline points="${roc.curve.map((p) => `${X(p.fpr)},${Y(p.tpr)}`).join(' ')}" fill="none" stroke="${colors[0]}" stroke-width="3"/>`;
  if (roc.cutoffMetrics) {
    body += `<circle cx="${X(1 - roc.cutoffMetrics.specificity)}" cy="${Y(roc.cutoffMetrics.sensitivity)}" r="6" fill="${colors[1]}" stroke="#fff" stroke-width="1.5"/>`;
  }
  return chartFrame(`ROC curve — AUC = ${fmt(roc.auc)} (95% CI ${fmtCI(roc.aucCI95)}), n=${roc.n}`,
    '1 − specificity (false-positive rate)', 'Sensitivity (true-positive rate)', body,
    [{ label: 'ROC', color: colors[0] }, { label: 'Chance', color: '#999999' },
     ...(roc.cutoffMetrics ? [{ label: `Cut-off ${fmt(roc.cutoffMetrics.cutoff)}`, color: colors[1] }] : [])],
    paletteName || 'color');
}
function chooseChartType(varType, groupType, requested) {
  if (requested && requested !== 'auto') return requested;
  if (['numeric', 'ordinal'].includes(varType) && ['categorical', 'binary'].includes(groupType)) return 'boxplot';
  if (['numeric', 'ordinal'].includes(varType) && ['numeric', 'ordinal'].includes(groupType)) return 'scatter';
  if (['categorical', 'binary'].includes(varType) && ['categorical', 'binary'].includes(groupType)) return 'groupedBar';
  return ['numeric', 'ordinal'].includes(varType) ? 'histogram' : 'bar';
}
function drawChart() {
  const col = $('chartVar').value;
  const groupCol = $('chartGroup') ? $('chartGroup').value : '';
  const paletteName = $('chartPalette') ? $('chartPalette').value : 'color';
  if (!col) return;
  const type = chooseChartType(state.varTypes[col], groupCol ? state.varTypes[groupCol] : '', $('chartType') ? $('chartType').value : 'auto');
  let svg = '', n = 0, rCode = '';
  try {
    if (type === 'histogram') {
      const vals = numericValues(col); n = vals.length;
      if (!n) throw new Error('لا قيم رقمية للرسم.');
      const min = Math.min(...vals), max = Math.max(...vals);
      const bins = Math.min(15, Math.max(5, Math.ceil(Math.sqrt(n))));
      const width = (max - min) / bins || 1;
      const counts = new Array(bins).fill(0);
      vals.forEach((v) => { counts[Math.min(bins - 1, Math.floor((v - min) / width))]++; });
      svg = barChartSVG(`توزيع ${col} (n=${n})`, counts.map((_, i) => fmt(min + i * width, 1)), counts, paletteName, 'العدد · Count');
      rCode = `hist(data$${rName(col)}, main = "${col}", xlab = "${col}", col = "#0b5563")`;
    } else if (type === 'bar') {
      const freq = S.frequencies(colValues(col).filter((v) => !isMissing(v)));
      n = freq.reduce((a, f) => a + f.n, 0);
      svg = barChartSVG(`عدد كل قيمة في ${col} (n=${n})`, freq.map((f) => f.value), freq.map((f) => f.n), paletteName);
      rCode = `barplot(table(data$${rName(col)}), main = "${col}", ylab = "Count")`;
    } else if (type === 'groupedBar') {
      if (!groupCol) throw new Error('اختاري متغير مجموعة للرسم المجمع.');
      const cats = distinctValues(col), groups = distinctValues(groupCol);
      const series = groups.map((g) => ({ label: String(g), values: cats.map((c) =>
        rows().filter((r) => String(r[col]) === String(c) && String(r[groupCol]) === String(g)).length) }));
      n = series.reduce((a, s) => a + s.values.reduce((x, y) => x + y, 0), 0);
      svg = groupedBarSVG(`${col} حسب ${groupCol} (n=${n})`, cats, series, paletteName);
      rCode = `barplot(table(data$${rName(col)}, data$${rName(groupCol)}), beside = TRUE, legend.text = TRUE, ylab = "Count")`;
    } else if (type === 'boxplot') {
      const groups = groupCol ? distinctValues(groupCol).map((g) => ({ label: String(g),
        values: rows().filter((r) => String(r[groupCol]) === String(g)).map((r) => toNum(r[col])).filter((v) => v !== null) }))
        : [{ label: col, values: numericValues(col) }];
      n = groups.reduce((a, g) => a + g.values.length, 0);
      if (!n) throw new Error('لا قيم رقمية للرسم.');
      svg = boxplotSVG(`Boxplot: ${col}${groupCol ? ' حسب ' + groupCol : ''} (n=${n})`, groups, col, paletteName);
      rCode = groupCol ? `boxplot(${rName(col)} ~ ${rName(groupCol)}, data = data, ylab = "${col}")`
        : `boxplot(data$${rName(col)}, ylab = "${col}")`;
    } else if (type === 'scatter') {
      if (!groupCol) throw new Error('اختاري المتغير الرقمي الثاني للرسم الانتشاري.');
      const [x, y] = pairedArrays(groupCol, col); n = x.length;
      if (n < 3) throw new Error('أزواج مكتملة أقل من 3.');
      svg = scatterSVG(`${col} مقابل ${groupCol} (n=${n})`, x, y, groupCol, col, paletteName);
      rCode = `plot(data$${rName(groupCol)}, data$${rName(col)}, xlab = "${groupCol}", ylab = "${col}")
abline(lm(${rName(col)} ~ ${rName(groupCol)}, data = data))`;
    } else if (type === 'line') {
      const measureCols = [col, ...(groupCol && groupCol !== col ? [groupCol] : [])];
      const means = measureCols.map((c) => {
        const vals = numericValues(c);
        return vals.length ? S.mean(vals) : null;
      });
      n = rows().length;
      svg = lineChartSVG(`متوسط القياسات المتكررة (n=${n} صف)`, measureCols,
        [{ label: 'المتوسط · Mean', values: means }], 'المتوسط · Mean', paletteName);
      rCode = `plot(c(${means.map((v) => v === null ? 'NA' : fmt(v, 6)).join(', ')}), type = "b", xaxt = "n", xlab = "Measurement", ylab = "Mean")
axis(1, at = seq_along(c(${measureCols.map((c) => `"${c}"`).join(', ')})), labels = c(${measureCols.map((c) => `"${c}"`).join(', ')}))`;
    }
  } catch (err) {
    $('chartBox').innerHTML = `<p class="warn">${esc(err.message || String(err))}</p>`;
    return;
  }
  currentChartSVG = svg;
  $('chartBox').innerHTML = svg;
  $('chartPngBtn').classList.remove('hidden');
  $('chartSvgBtn').classList.remove('hidden');
  const spec = { type, variable: col, group: groupCol || null, palette: paletteName, n };
  state.charts = state.charts || [];
  state.charts.push({ ...spec, svg, rCode });
  audit('chart_drawn', spec);
}
function downloadChartPNG() {
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width * 2; canvas.height = img.height * 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((b) => download('statmed-chart.png', b), 'image/png');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(currentChartSVG);
}


/* ---------- Study setup wizard & suggested analysis plan ---------- */
function collectStudy() {
  const val = (id) => ($(id) ? $(id).value.trim() : '');
  state.study = {
    researchQuestion: val('studyQuestion'), primaryObjective: val('studyObjective'),
    secondaryObjectives: val('studySecondaryObjectives'), design: val('studyDesign'),
    population: val('studyPopulation'), exposure: val('studyExposure'), comparator: val('studyComparator'),
    primaryOutcome: val('studyPrimaryOutcome'), primaryOutcomeType: val('studyOutcomeType'),
    secondaryOutcomes: val('studySecondaryOutcomes'), confounders: val('studyConfounders'),
    mapping: {
      outcomeColumn: val('mapOutcome'), exposureColumn: val('mapExposure'),
      timeColumn: val('mapTime'), eventColumn: val('mapEvent'),
      covariates: [...document.querySelectorAll('#mapCovariates input:checked')].map((i) => i.value),
    },
  };
  return state.study;
}
function populateStudyMapping() {
  const box = $('studyMapping');
  if (!box || !state.headers.length) return;
  box.classList.remove('hidden');
  const cols = analysable();
  const fill = (id, allowNone) => {
    const el = $(id); if (!el) return;
    const prev = el.value;
    el.innerHTML = (allowNone ? '<option value="">— لا شيء —</option>' : '') +
      cols.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
    if (cols.includes(prev)) el.value = prev;
  };
  fill('mapOutcome', true); fill('mapExposure', true); fill('mapTime', true); fill('mapEvent', true);
  // sensible defaults only as visible suggestions the user can change
  const guess = (re) => cols.find((h) => re.test(h.toLowerCase())) || '';
  if (!$('mapOutcome').value) $('mapOutcome').value = guess(/outcome|event|death|result|ناتج|حدث/) || '';
  if (!$('mapExposure').value) $('mapExposure').value = guess(/group|treatment|exposure|arm|مجموعة|علاج/) || '';
  if (!$('mapTime').value) $('mapTime').value = guess(/time|follow|duration|زمن|متابعة/) || '';
  if (!$('mapEvent').value) $('mapEvent').value = guess(/event|status|death|حدث|حالة/) || '';
  $('mapCovariates').innerHTML = cols.map((h) =>
    `<label><input type="checkbox" value="${esc(h)}"> ${esc(h)}</label>`).join('');
}
function suggestPlan() {
  const st = collectStudy();
  const outcomeType = st.primaryOutcomeType ||
    (st.mapping.outcomeColumn ? state.varTypes[st.mapping.outcomeColumn] : '');
  const items = [];
  const add = (title, rationale, action) => items.push({ title, rationale, action: action || null });
  add('وصف العينة وTable 1' + (st.mapping.exposureColumn ? ` حسب ${st.mapping.exposureColumn}` : ''),
    'يعرض خصائص المشاركين والتوازن بين المجموعات قبل أي اختبار.', { kind: 'table1' });
  let primary = null;
  if (st.design === 'questionnaire' || outcomeType === 'score') {
    primary = { kind: 'questionnaire' };
    add('ثبات الاستبيان ودرجات المجالات (Cronbach alpha وitem-total)',
      'الهدف تحقق من أداة قياس؛ الثبات والدرجات قبل أي مقارنة.', primary);
  } else if (outcomeType === 'time-to-event' || (!outcomeType && st.mapping.timeColumn && st.mapping.eventColumn)) {
    primary = { kind: 'survival' };
    add('Kaplan-Meier وmedian survival وlog-rank بين مجموعتين',
      'الناتج زمن حتى حدث مع رقابة censoring محتملة؛ المتوسطات العادية مضللة.', primary);
    add('Cox proportional hazards للضبط بالتعرض ومتغيرات الضبط المختارة',
      'تقدير HR معدّل مع Efron ties وفحص Schoenfeld للتناسب؛ راجعي الأحداث لكل متغير والرقابة.', { kind: 'analysis', type: 'cox' });
  } else if (st.design === 'before-after' && outcomeType === 'binary') {
    primary = { kind: 'analysis', type: 'mcnemar' };
    add('McNemar للقياس الثنائي المزدوج قبل/بعد',
      'نفس الأفراد قبل وبعد؛ الاختبار يعتمد على الأزواج المختلفة discordant pairs.', primary);
  } else if (outcomeType === 'binary' || outcomeType === 'categorical') {
    primary = { kind: 'analysis', type: 'compareCategorical' };
    add('مقارنة النسب بـ Chi-square/Fisher مع OR وRR وفرق النسب وفترات ثقة 95%',
      'الناتج فئوي/ثنائي؛ النسب وحجم التأثير أهم من p وحدها.', primary);
    if (st.mapping.covariates.length) add('Logistic regression للضبط بمتغيرات مختارة صراحة',
      'تقدير ارتباط معدّل بالعوامل المربكة المحددة مسبقًا، دون ادعاء سببية.', { kind: 'analysis', type: 'logistic' });
    add('ROC/AUC إن كان الهدف تقييم مؤشر تشخيصي، وkappa/ICC/Bland-Altman إن كان الهدف اتفاق قياس',
      'تُختار فقط عند ملاءمة سؤال التشخيص/الاتفاق، مع cut-off سريري لا Youden وحده.', { kind: 'analysis', type: 'roc' });
  } else if (st.design === 'before-after') {
    primary = { kind: 'analysis', type: 'paired' };
    add('Paired t-test وWilcoxon signed-rank للقياس قبل/بعد',
      'القياسات مزدوجة على نفس الأفراد.', primary);
    add('عند أكثر من قياسين: repeated-measures ANOVA/Friedman للرقمي أو Cochran Q للثنائي',
      'اختيار الاختبار حسب نوع القياس وعدد النقاط الزمنية، مع فحص sphericity للرقمي.', { kind: 'analysis', type: 'repeated' });
  } else if (outcomeType === 'numeric' || outcomeType === 'ordinal') {
    primary = { kind: 'analysis', type: 'compareNumeric' };
    add('Welch t-test وMann-Whitney U مع فرق المتوسطات وحجم التأثير',
      'ناتج رقمي بين مجموعتين؛ عرض الاختبارين مع توصية حسب الالتواء/الترتيبية.', primary);
    if (st.mapping.covariates.length) add('Linear regression للضبط بمتغيرات مختارة صراحة',
      'تقدير فرق معدّل بالعوامل المربكة المحددة مسبقًا.', { kind: 'analysis', type: 'linear' });
    if (st.mapping.covariates.length) add('ANCOVA عند مقارنة مجموعات مع covariate أساسي واحد، وtwo-way ANOVA عند وجود عاملين',
      'بدائل منظمة للانحدار عند ملاءمة التصميم، مع فحص التفاعل وتجانس الميول.', { kind: 'analysis', type: 'ancova' });
  } else {
    add('حددي نوع الناتج الرئيسي واربطيه بعمود لاقتراح اختبار أساسي',
      'اختيار الاختبار يعتمد على نوع الناتج وتصميم الدراسة وعدد المجموعات.', null);
  }
  if (['cohort', 'case-control', 'cross-sectional'].includes(st.design))
    add('تحليل حساسية: إعادة التحليل الأساسي بمعالجة بديلة للقيم المفقودة',
      'يُظهر مدى حساسية النتيجة لقرارات التنظيف، وتُوثق كل نسخة في سجل التدقيق.', null);
  if (st.design === 'systematic-review')
    add('تنبيه: StatMed لا يجري بحثًا منهجيًا أو meta-analysis في هذه النسخة',
      'استخدمي PRISMA للإبلاغ وأداة متخصصة للتجميع الكمي.', null);
  add('حجم العينة/القوة عند التخطيط أو تفسير نتيجة غير دالة',
    'يُحسب من حجم تأثير مبرر علميًا لا من نتيجة الدراسة نفسها بأثر رجعي.', { kind: 'samplesize' });
  state.suggestedPlan = { generatedAt: new Date().toISOString(), outcomeType, items, primary };
  state.planApproved = false;
  $('suggestedPlanBox').innerHTML = '<article class="result"><h4>خطة التحليل المقترحة · Suggested analysis plan</h4>' +
    (st.researchQuestion ? `<p><strong>السؤال البحثي:</strong> ${esc(st.researchQuestion)}</p>` : '') +
    (st.primaryObjective ? `<p><strong>الهدف الرئيسي:</strong> ${esc(st.primaryObjective)}</p>` : '') +
    '<ol>' + items.map((it) => `<li><strong>${esc(it.title)}</strong><br><span class="en">${esc(it.rationale)}</span></li>`).join('') + '</ol>' +
    '<p class="warn">راجعي الخطة وعدّلي الربط بالأعمدة عند الحاجة، ثم اعتمديها قبل تشغيل التحليل الأساسي. يمكنك أيضًا تشغيل أي تحليل منفردًا من قسم التحليلات.</p></article>';
  $('approvePlanBtn').classList.remove('hidden');
  $('runPlanBtn').classList.add('hidden');
  audit('analysis_plan_suggested', { design: st.design, outcomeType, items: items.length });
}
function approvePlan() {
  collectStudy();
  if (!state.suggestedPlan) suggestPlan();
  state.planApproved = true;
  $('runPlanBtn').classList.remove('hidden');
  audit('analysis_plan_approved', { design: state.study.design, primary: state.suggestedPlan.primary });
  $('suggestedPlanBox').insertAdjacentHTML('beforeend',
    '<p class="hint">✅ اعتُمدت الخطة. شغّلي التحليل الأساسي الآن أو أي تحليل منفرد من الأسفل.</p>');
}
function runApprovedPlan() {
  collectStudy();
  if (!state.planApproved || !state.suggestedPlan) { approvePlan(); return; }
  const primary = state.suggestedPlan.primary;
  const m = state.study.mapping;
  audit('approved_plan_run_started', { primary });
  if (!primary) { $('step-analysis').scrollIntoView({ behavior: 'smooth' }); return; }
  if (primary.kind === 'questionnaire') { $('step-questionnaire').scrollIntoView({ behavior: 'smooth' }); return; }
  if (primary.kind === 'samplesize') { $('step-samplesize').scrollIntoView({ behavior: 'smooth' }); return; }
  if (primary.kind === 'table1') {
    state.table1Group = m.exposureColumn || '';
    if ($('table1Group')) $('table1Group').value = state.table1Group;
    $('table1Box').innerHTML = table1HTML(state.table1Group);
    $('step-desc').scrollIntoView({ behavior: 'smooth' }); return;
  }
  if (primary.kind === 'survival') {
    $('analysisType').value = 'survival'; renderAnalysisFields();
    if (m.timeColumn) $('fTime').value = m.timeColumn;
    if (m.eventColumn) $('fEvent').value = m.eventColumn;
    if (m.exposureColumn && $('fGroup')) $('fGroup').value = m.exposureColumn;
    runAnalysis(); $('step-analysis').scrollIntoView({ behavior: 'smooth' }); return;
  }
  if (primary.kind === 'analysis') {
    $('analysisType').value = primary.type; renderAnalysisFields();
    if (m.outcomeColumn && $('fOutcome')) $('fOutcome').value = m.outcomeColumn;
    if (m.exposureColumn && $('fGroup')) $('fGroup').value = m.exposureColumn;
    if (primary.type === 'cox') {
      if (m.timeColumn) $('fTime').value = m.timeColumn;
      if (m.eventColumn) $('fEvent').value = m.eventColumn;
      const preds = [m.exposureColumn, ...m.covariates].filter(Boolean);
      document.querySelectorAll('#fPredictors input').forEach((i) => { i.checked = preds.includes(i.value); });
    }
    if (['logistic', 'linear'].includes(primary.type)) {
      const preds = [m.exposureColumn, ...m.covariates].filter(Boolean);
      document.querySelectorAll('#fPredictors input').forEach((i) => { i.checked = preds.includes(i.value); });
    }
    runAnalysis(); $('step-analysis').scrollIntoView({ behavior: 'smooth' });
  }
}

/* ---------- Reporting checklists (abridged aids, not official forms) ---------- */
const REPORTING_GUIDELINES = {
  STROBE: { name: 'STROBE — دراسات ملاحظية', url: 'https://www.strobe-statement.org/', items: [
    'ذكر تصميم الدراسة في العنوان أو الملخص', 'خلفية وأهداف/فرضيات محددة',
    'المكان والتواريخ ومصادر البيانات وطريقة اختيار المشاركين', 'تعريف التعرض والنواتج والمتغيرات المربكة',
    'جهود تقليل التحيز وحجم العينة ومعالجة القيم المفقودة', 'الطرق الإحصائية بالتفصيل',
    'تدفق المشاركين وخصائصهم وبيانات النواتج', 'النتائج الأساسية بتقديرات وفترات ثقة',
    'الحدود والتفسير وقابلية التعميم'] },
  CONSORT: { name: 'CONSORT — تجارب عشوائية', url: 'https://www.consort-spirit.org/', items: [
    'تعريف الدراسة كتجربة عشوائية في العنوان/الملخص', 'الخلفية والأهداف وتصميم التجربة',
    'معايير الأهلية والتدخلات والنواتج وحجم العينة', 'توليد تسلسل العشوائية وإخفاء التخصيص والتنفيذ',
    'التعمية ومن جرى تعميتهم', 'مخطط تدفق المشاركين والتوظيف والمتابعة',
    'البيانات الأساسية والأعداد المحللة', 'النواتج والتقديرات وفترات الثقة والأضرار',
    'الحدود وقابلية التعميم والتفسير'] },
  PRISMA: { name: 'PRISMA 2020 — مراجعات منهجية', url: 'https://www.prisma-statement.org/', items: [
    'معايير الأهلية ومصادر المعلومات واستراتيجية البحث الكاملة', 'عملية اختيار الدراسات وجمع البيانات',
    'تقييم خطر التحيز في الدراسات المشمولة', 'مقاييس التأثير وطرق التجميع الكمي',
    'تقييم تحيز الإبلاغ ويقين الأدلة', 'مخطط تدفق PRISMA وخصائص الدراسات',
    'نتائج التجميعات والتحليلات الفرعية/الحساسية', 'الحدود والتفسير والتمويل وتسجيل البروتوكول'] },
  SAMPL: { name: 'SAMPL — إبلاغ إحصائي', url: 'https://www.equator-network.org/reporting-guidelines/sampl/', items: [
    'ذكر البرنامج الإحصائي وإصداره', 'أسماء الاختبارات كاملة وتفاصيلها',
    'قيم p الدقيقة لا مجرد p<0.05', 'تقديرات مع فترات ثقة 95% وأحجام تأثير',
    'وصف معالجة القيم المفقودة والمقارنات المتعددة'] },
};
function renderReporting() {
  const code = $('reportingGuideline').value;
  state.reporting.guideline = code;
  const box = $('reportingBox');
  if (!code) { box.innerHTML = ''; return; }
  const g = REPORTING_GUIDELINES[code];
  if (!state.reporting.checked[code]) state.reporting.checked[code] = {};
  box.innerHTML = `<p class="hint"><strong>${esc(g.name)}</strong> — قائمة مساعدة مختصرة. المصدر الرسمي: <a href="${g.url}" target="_blank" rel="noopener">${g.url}</a></p>` +
    '<div class="check-list">' + g.items.map((item, i) =>
      `<label><input type="checkbox" class="reporting-item" data-i="${i}" ${state.reporting.checked[code][i] ? 'checked' : ''}> ${esc(item)}</label>`).join('') + '</div>';
  box.querySelectorAll('.reporting-item').forEach((cb) => cb.addEventListener('change', () => {
    state.reporting.checked[code][cb.dataset.i] = cb.checked;
    audit('reporting_item_toggled', { guideline: code, item: Number(cb.dataset.i) + 1, checked: cb.checked });
  }));
  audit('reporting_guideline_selected', { guideline: code });
}
function reportingSummary() {
  const code = state.reporting.guideline;
  if (!code || !REPORTING_GUIDELINES[code]) return null;
  const g = REPORTING_GUIDELINES[code];
  const checked = state.reporting.checked[code] || {};
  return { guideline: code, name: g.name, officialUrl: g.url,
    items: g.items.map((item, i) => ({ item, done: !!checked[i] })),
    done: g.items.filter((_, i) => checked[i]).length, total: g.items.length };
}

/* ---------- Analysis UI ---------- */
const optList = (cols) => cols.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
function setupAnalysisUI() { renderAnalysisFields(); }
function renderAnalysisFields() {
  const type = $('analysisType').value;
  const num = colsOfType(['numeric', 'ordinal']);
  const cat = colsOfType(['categorical', 'binary']);
  const bin = colsOfType(['binary', 'categorical']);
  const all = analysable();
  const sel = (id, label, cols) => `<label>${label} <select id="${id}">${optList(cols)}</select></label>`;
  const checks = (id, label, cols) => `<div><p class="hint" style="margin:4px 0">${label}</p><div class="check-list" id="${id}">` +
    cols.map((h) => `<label><input type="checkbox" value="${esc(h)}"> ${esc(h)}</label>`).join('') + '</div></div>';
  let html = '';
  if (type === 'compareNumeric') html = sel('fOutcome', 'المتغير الرقمي · Numeric outcome', num) + sel('fGroup', 'متغير التجميع (مجموعتان) · Group', cat) +
    '<label>اختبار t المستخدم · t-test variant <select id="fTTest">' +
    '<option value="auto">تلقائي حسب Levene · Auto (Levene-based)</option>' +
    '<option value="welch">Welch t-test — تباين غير متساوٍ</option>' +
    '<option value="student">Student t-test (pooled) — تباين متساوٍ</option></select></label>' +
    '<p class="hint small">فحص Levene (مركزي على المتوسط) وBrown-Forsythe (مركزي على الوسيط) يُحسبان دائمًا، وتُعرض النتيجتان مع توصية صريحة بأيهما يُستخدم.</p>';
  else if (type === 'compareCategorical') html = sel('fOutcome', 'المتغير الفئوي/الثنائي · Outcome', bin) + sel('fGroup', 'متغير التجميع · Group', cat) +
    '<label>اختبار الجدول · Table test <select id="fCatTest">' +
    '<option value="auto">تلقائي · Auto — Chi-square، وFisher–Freeman–Halton لو أي خلية متوقعة أقل من 5</option>' +
    '<option value="chisq">Chi-square فقط</option>' +
    '<option value="fisher">Fisher–Freeman–Halton exact دائمًا</option></select></label>' +
    '<p class="hint small">لجداول أكبر من 2×2 يُحسب Fisher–Freeman–Halton بالتعداد الدقيق للجداول ذات الحدود الثابتة، وإذا زاد عدد الجداول عن حد التعداد يُقدَّر بـMonte Carlo (100,000 تكرار، seed ثابت) ويُذكر ذلك في النتيجة. بعد نتيجة كلية دالة تُعرض مقارنات زوجية (كل مستوى مقابل كل مستوى) مصححة بـHolm وBonferroni.</p>';
  else if (type === 'multiGroup') html = sel('fOutcome', 'المتغير الرقمي · Numeric outcome', num) + sel('fGroup', 'متغير التجميع (3+ مجموعات) · Group', cat);
  else if (type === 'correlation') html = sel('fX', 'المتغير الأول · X', num) + sel('fY', 'المتغير الثاني · Y', num);
  else if (type === 'paired') html = sel('fBefore', 'قبل · Before', num) + sel('fAfter', 'بعد · After', num);
  else if (type === 'logistic') html = sel('fOutcome', 'الناتج الثنائي · Binary outcome', bin) + checks('fPredictors', 'المتنبئات (اختيار صريح) · Predictors', all);
  else if (type === 'linear') html = sel('fOutcome', 'الناتج الرقمي · Numeric outcome', num) + checks('fPredictors', 'المتنبئات (اختيار صريح) · Predictors', all);
  else if (type === 'cox') html = sel('fTime', 'زمن المتابعة · Follow-up time', num) +
    sel('fEvent', 'عمود الحدث · Event column', bin) +
    '<label>قيمة الحدث · Event value <input type="text" id="fEventValue" value="1" class="num"></label>' +
    checks('fPredictors', 'المتنبئات (اختيار صريح؛ identifier مستبعد) · Predictors', all) +
    '<p class="hint small">الحدث = القيمة المدخلة، وأي قيمة أخرى غير مفقودة رقابة censored. يُستخدم Efron ties كما في R survival::coxph افتراضيًا.</p>';
  else if (type === 'oneSample') html = sel('fOutcome', 'المتغير الرقمي · Numeric variable', num) +
    '<label>القيمة المرجعية μ · Reference value <input type="number" id="fMu" value="0" step="any" class="num"></label>';
  else if (type === 'oneProportion') html = sel('fOutcome', 'المتغير الثنائي · Binary variable', bin) +
    '<label>قيمة الحدث · Event value <input type="text" id="fEventValue" value="1"></label>' +
    '<label>النسبة المرجعية p0 · Reference proportion <input type="number" id="fP0" value="0.5" step="0.01" min="0.01" max="0.99" class="num"></label>';
  else if (type === 'mcnemar') html = sel('fBefore', 'قبل · Before (binary)', bin) + sel('fAfter', 'بعد · After (binary)', bin) +
    '<label>قيمة الحدث · Event value <input type="text" id="fEventValue" value="1"></label>';
  else if (type === 'repeated') html = '<label>نوع القياسات · Measurement type <select id="fRepeatedKind">' +
    '<option value="numeric">رقمية · RM-ANOVA + Friedman</option><option value="binary">ثنائية · Cochran Q</option></select></label>' +
    checks('fMeasures', 'أعمدة القياسات المتكررة بالترتيب · Repeated measures', all) +
    '<label>قيمة الحدث للثنائي · Event value <input type="text" id="fEventValue" value="1"></label>';
  else if (type === 'twoWay') html = sel('fOutcome', 'الناتج الرقمي · Numeric outcome', num) +
    sel('fFactorA', 'العامل الأول · Factor A', cat) + sel('fFactorB', 'العامل الثاني · Factor B', cat);
  else if (type === 'ancova') html = sel('fOutcome', 'الناتج الرقمي · Numeric outcome', num) +
    sel('fGroup', 'المجموعة · Group', cat) + sel('fCovariate', 'Covariate رقمي', num);
  else if (type === 'roc') html = sel('fScore', 'الدرجة / المؤشر · Score (higher = positive)', num) +
    sel('fOutcome', 'الناتج الثنائي · Binary outcome', bin) +
    '<label>قيمة الحالة الإيجابية · Positive value <input type="text" id="fEventValue" value="1"></label>' +
    '<label>Cut-off يختاره المستخدم (اختياري) <input type="number" id="fCutoff" step="any" class="num" placeholder="مثال: 0.5"></label>';
  else if (type === 'agreement') html = '<label>نوع الاتفاق · Agreement type <select id="fAgreementKind">' +
    '<option value="kappa">Cohen kappa — فئوي</option><option value="icc">ICC — رقمي/مقيّمون</option>' +
    '<option value="bland">Bland-Altman — طريقتا قياس</option></select></label>' +
    sel('fA', 'العمود الأول · First', all) + sel('fB', 'العمود الثاني · Second', all) +
    checks('fRaters', 'أعمدة ICC (قياسات/مقيّمون)', num);
  else if (type === 'survival') html = sel('fTime', 'زمن المتابعة · Follow-up time', num) +
    sel('fEvent', 'عمود الحدث · Event column', bin) +
    '<label>قيمة الحدث · Event value <input type="text" id="fEventValue" value="1" class="num"></label>' +
    '<label>المجموعة (اختياري، مجموعتان للـ log-rank) · Group <select id="fGroup"><option value="">— بدون مجموعة —</option>' + optList(cat) + '</select></label>' +
    '<p class="hint small">الحدث = القيمة المدخلة، وأي قيمة أخرى غير مفقودة تُعامل كرقابة censored. تحققي من الترميز قبل التشغيل.</p>';
  $('analysisFields').innerHTML = html || '<p class="warn">لا متغيرات مناسبة لهذا التحليل.</p>';
}
function checkedValues(id) {
  return [...document.querySelectorAll('#' + id + ' input:checked')].map((i) => i.value);
}
function addResult(title, html, csvRows, rCode, spec) {
  state.analyses.push({ title, html, csvRows, rCode, spec });
  audit('analysis_run', { title, spec });
  renderResults();
}
function renderResults() {
  $('resultsBox').innerHTML = state.analyses.map((a, i) =>
    `<article class="result"><h4>${i + 1}. ${esc(a.title)}</h4>${a.html}</article>`).join('');
}
function modelWarningsHTML(warnings, label) {
  if (!warnings || !warnings.length) return '';
  return `<div class="warn-block" role="alert"><p class="warn-title">⚠️ ${esc(label)} (${warnings.length})</p><ul>` +
    warnings.map((w) => `<li>${esc(w)}</li>`).join('') + '</ul></div>';
}
const sigNote = (p) => p < 0.05
  ? 'النتيجة دالة إحصائيًا عند مستوى 0.05، لكن الدلالة لا تعني أهمية إكلينيكية ولا علاقة سببية.'
  : 'لا دليل كافٍ على فرق/ارتباط عند مستوى 0.05؛ هذا لا يثبت عدم وجود فرق.';
function splitByGroup(outcomeCol, groupCol) {
  const levels = distinctValues(groupCol);
  return levels.map((lv) => ({
    level: lv,
    values: rows().filter((r) => String(r[groupCol]) === String(lv)).map((r) => toNum(r[outcomeCol])).filter((v) => v !== null),
  }));
}
function runAnalysis() {
  showError('analysisError', '');
  const type = $('analysisType').value;
  try {
    if (type === 'compareNumeric') runCompareNumeric();
    else if (type === 'compareCategorical') runCompareCategorical();
    else if (type === 'multiGroup') runMultiGroup();
    else if (type === 'correlation') runCorrelation();
    else if (type === 'paired') runPaired();
    else if (type === 'logistic') runRegression(true);
    else if (type === 'linear') runRegression(false);
    else if (type === 'survival') runSurvival();
    else if (type === 'cox') runCox();
    else if (type === 'oneSample') runOneSample();
    else if (type === 'oneProportion') runOneProportion();
    else if (type === 'mcnemar') runMcNemar();
    else if (type === 'repeated') runRepeated();
    else if (type === 'twoWay') runTwoWay();
    else if (type === 'ancova') runAncova();
    else if (type === 'roc') runROC();
    else if (type === 'agreement') runAgreement();
  } catch (err) { showError('analysisError', err.message || String(err)); }
}
function runCompareNumeric() {
  const outcome = $('fOutcome').value, group = $('fGroup').value;
  const groups = splitByGroup(outcome, group);
  if (groups.length !== 2) throw new Error(`متغير التجميع ${group} له ${groups.length} مستوى؛ هذا التحليل يحتاج مجموعتين بالضبط. استخدمي تحليل أكثر من مجموعتين.`);
  if (groups.some((g) => g.values.length < 2)) throw new Error('إحدى المجموعتين بها أقل من مشاهدتين رقميتين.');
  const [g1, g2] = groups;
  const w = S.welchT(g1.values, g2.values);
  const st = S.studentT(g1.values, g2.values);
  const lev = S.leveneTest([g1.values, g2.values], 'mean');
  const levBF = S.leveneTest([g1.values, g2.values], 'median');
  const mw = S.mannWhitney(g1.values, g2.values);
  const skew1 = S.describeNumeric(g1.values).skewness, skew2 = S.describeNumeric(g2.values).skewness;
  const recommendMW = Math.abs(skew1) > 1 || Math.abs(skew2) > 1 || state.varTypes[outcome] === 'ordinal';
  // t-test variant: explicit choice, or the Levene-based recommendation.
  const variantEl = $('fTTest');
  const requested = variantEl && variantEl.value ? variantEl.value : 'auto';
  const variancesEqual = !(lev.p < 0.05);
  const recommended = variancesEqual ? 'student' : 'welch';
  const chosen = requested === 'auto' ? recommended : requested;
  const t = chosen === 'student' ? st : w;
  const otherT = chosen === 'student' ? w : st;
  const tLabel = chosen === 'student' ? 'Student t-test (pooled)' : 'Welch t-test';
  const otherLabel = chosen === 'student' ? 'Welch t-test' : 'Student t-test (pooled)';
  const tLine = (r, label, used) =>
    `<p${used ? ' class="chosen-test"' : ''}><strong>${label}${used ? ' ✔ (المُستخدم في التقرير وCSV)' : ' (بديل)'}:</strong> t(${fmt(r.df, 2)}) = ${fmt(r.statistic)}، ${pText(r.p)} · فرق المتوسطات (${esc(g1.level)} − ${esc(g2.level)}) = ${fmt(r.meanDiff)} (95% CI: ${fmtCI(r.ci95)}) · Cohen d = ${fmt(r.cohenD)}</p>`;
  const leveneLine = `<p><strong>فحص تجانس التباين · Levene:</strong> Levene (مركزي على المتوسط) F(${lev.df1}, ${lev.df2}) = ${fmt(lev.statistic)}، ${pText(lev.p)} · Brown–Forsythe (مركزي على الوسيط) F(${levBF.df1}, ${levBF.df2}) = ${fmt(levBF.statistic)}، ${pText(levBF.p)}</p>`;
  const tAdvice = variancesEqual
    ? `التباين متجانس (Levene p ≥ 0.05)، لذا Student t-test (pooled) مقبول، وهو الأقوى قليلًا عند تساوي أحجام المجموعتين؛ Welch يبقى الأكثر أمانًا عند اختلاف الأحجام أو الشك في التجانس.`
    : `التباين غير متجانس (Levene p < 0.05)، لذا يُستخدم Welch t-test (لا يفترض تساوي التباين) ولا يُعتمد على Student pooled هنا.`;
  const manualNote = requested !== 'auto' && requested !== recommended
    ? ` اخترتِ ${requested === 'student' ? 'Student pooled' : 'Welch'} يدويًا بينما يشير Levene إلى ${recommended === 'student' ? 'Student pooled' : 'Welch'}؛ النتيجة المعروضة تتبع اختيارك مع تسجيل السبب في التقرير.`
    : '';
  const html = `
    <p>${esc(g1.level)}: n=${w.n1}، mean (SD) = ${fmt(w.mean1)} (${fmt(w.sd1)})، median = ${fmt(mw.median1)} ·
       ${esc(g2.level)}: n=${w.n2}، mean (SD) = ${fmt(w.mean2)} (${fmt(w.sd2)})، median = ${fmt(mw.median2)}</p>
    ${leveneLine}
    ${tLine(w, 'Welch t-test', chosen === 'welch')}
    ${tLine(st, 'Student t-test (pooled)', chosen === 'student')}
    <p><strong>Mann-Whitney U:</strong> U = ${fmt(mw.statistic, 1)}، z = ${fmt(mw.z)}، ${pText(mw.p)} (${mw.exact ? 'exact p' : 'normal approximation'}) · rank-biserial r = ${fmt(mw.rankBiserial)}</p>
    <p class="interp">التوصية: ${tAdvice}${manualNote} ${recommendMW
      ? 'التوزيع ملتوي أو المتغير ترتيبي، لذا يُفضَّل الاعتماد على Mann-Whitney U مع عرض الوسيطين.'
      : 'لا التواء شديد ظاهر، لذا اختبار t مناسب مع عرض المتوسطين وفترة الثقة للفرق.'}
      ${sigNote(recommendMW ? mw.p : t.p)}</p>`;
  const csvRows = [
    [tLabel + ' (chosen)', outcome, group, t.n1 + t.n2, `t=${fmt(t.statistic)}`, `df=${fmt(t.df, 2)}`, t.p, `mean diff=${fmt(t.meanDiff)} (95% CI ${fmtCI(t.ci95)})`, `Cohen d=${fmt(t.cohenD)}`],
    [otherLabel + ' (alternative)', outcome, group, otherT.n1 + otherT.n2, `t=${fmt(otherT.statistic)}`, `df=${fmt(otherT.df, 2)}`, otherT.p, `mean diff=${fmt(otherT.meanDiff)} (95% CI ${fmtCI(otherT.ci95)})`, `Cohen d=${fmt(otherT.cohenD)}`],
    ['Levene homogeneity of variance', outcome, group, lev.n, `F=${fmt(lev.statistic)}`, `df=${lev.df1},${lev.df2}`, lev.p, `Brown-Forsythe (median-centred) p=${fmt(levBF.p)}`, ''],
    ['Mann-Whitney U', outcome, group, mw.n1 + mw.n2, `U=${fmt(mw.statistic, 1)}`, `z=${fmt(mw.z)}`, mw.p, mw.exact ? 'exact p' : 'normal approximation', `rank-biserial r=${fmt(mw.rankBiserial)}`],
  ];
  const rCode = `# مقارنة ${outcome} بين مجموعتي ${group}\n# ${tLabel}: Welch = var.equal = FALSE، Student pooled = var.equal = TRUE\nt.test(${rName(outcome)} ~ ${rName(group)}, data = data, var.equal = ${chosen === 'student' ? 'TRUE' : 'FALSE'})\n# فحص تجانس التباين (Levene; center = mean كما في SPSS، أو median كما في car الافتراضي)\n# install.packages("car")\ncar::leveneTest(${rName(outcome)} ~ factor(${rName(group)}), data = data, center = mean)\nwilcox.test(${rName(outcome)} ~ ${rName(group)}, data = data)  # Mann-Whitney (exact لصغير العينات بلا ties)`;
  addResult(`مقارنة ${outcome} حسب ${group}`, html, csvRows, rCode,
    { type: 'compareNumeric', outcome, group, tTest: chosen, leveneP: lev.p, leveneBrownForsytheP: levBF.p });
}
function countSmallCells(expected) {
  let k = 0;
  expected.forEach((r) => r.forEach((e) => { if (e < 5) k++; }));
  return k;
}
function postHocHTML(post, groupVar, outcomeVar) {
  const marginLabel = post.margin === 'rows' ? `مستويات ${groupVar}` : `مستويات ${outcomeVar}`;
  const rows = post.pairs.map((p) => {
    if (p.skipped) return `<tr><td>${esc(p.a)} مقابل ${esc(p.b)}</td><td colspan="6">لا تباين بين المستويين (أحد المستويين صفر في كل الفئات) — لا يُختبر</td></tr>`;
    return `<tr>
      <td>${esc(p.a)} مقابل ${esc(p.b)}</td>
      <td class="num-cell">${fmt(p.statistic)} (df=${p.df})</td>
      <td class="num-cell">${fmtP(p.pChiSquare)}</td>
      <td class="num-cell">${p.exact ? fmtP(p.exact.p) + (p.exact.method === 'monte-carlo' ? ' (MC)' : '') : '—'}</td>
      <td class="num-cell"><strong>${fmtP(p.pHolm)}</strong></td>
      <td class="num-cell">${fmtP(p.pBonferroni)}</td>
      <td>${p.significantHolm ? 'دال بعد Holm' : 'غير دال'}${p.smallCells ? ' · خلايا صغيرة: Fisher' : ''}</td></tr>`;
  }).join('');
  const smallPairs = post.pairs.filter((p) => !p.skipped && p.smallCells);
  const anyMC = smallPairs.some((p) => p.exact && p.exact.method === 'monte-carlo');
  return `<div class="posthoc"><p><strong>المقارنات البعدية الزوجية (${marginLabel}) — ${post.nComparisons} مقارنة:</strong>
    كل مستوى مقابل كل مستوى، مع تصحيح Holm وBonferroni للأخطاء المتعددة. الحكم على الدلالة يُبنى على p المصحح بـHolm.</p>
    <div class="table-scroll"><table class="table"><thead><tr><th>الزوج</th><th>χ² (df)</th><th>p خام (chi-square)</th><th>Exact p</th><th>Holm</th><th>Bonferroni</th><th>القرار</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${smallPairs.length ? `<p class="warn">تحذير: ${smallPairs.length} زوج فيها خلية متوقعة &lt; 5 (${smallPairs.map((p) => esc(p.a) + '–' + esc(p.b)).join('، ')})؛ عمود Exact p يعرض Fisher${anyMC ? ' (Monte Carlo حيث لزم)' : ''}، وهو الأنسب لهذه الأزواج بدل تقريب chi-square.</p>` : ''}
    </div>`;
}
function postHocRCode(post) {
  const rowsLine = post.margin === 'rows'
    ? 'prs <- combn(nrow(tab), 2, simplify = FALSE)   # أزواج مستويات متغير التجميع'
    : 'prs <- combn(ncol(tab), 2, simplify = FALSE)   # أزواج مستويات الناتج';
  const sub = post.margin === 'rows' ? 'tab[p, , drop = FALSE]' : 'tab[, p, drop = FALSE]';
  const labA = post.margin === 'rows' ? 'rownames(tab)[sapply(prs, function(pp) pp[1])]' : 'colnames(tab)[sapply(prs, function(pp) pp[1])]';
  const labB = post.margin === 'rows' ? 'rownames(tab)[sapply(prs, function(pp) pp[2])]' : 'colnames(tab)[sapply(prs, function(pp) pp[2])]';
  return `\n# المقارنات البعدية الزوجية مع تصحيح Holm وBonferroni\n${rowsLine}\npraw <- sapply(prs, function(p) suppressWarnings(chisq.test(${sub}, correct = FALSE)$p.value))
pexact <- sapply(prs, function(p) fisher.test(${sub})$p.value)  # للجداول الصغيرة (2 x k)
data.frame(a = ${labA}, b = ${labB}, p = praw, p_exact = pexact,
           holm = p.adjust(praw, "holm"), bonferroni = p.adjust(praw, "bonferroni"))`;
}
function runCompareCategorical() {
  const outcome = $('fOutcome').value, group = $('fGroup').value;
  if (outcome === group) throw new Error('اختاري متغيرين مختلفين.');
  const gLevels = distinctValues(group), oLevels = distinctValues(outcome);
  if (gLevels.length < 2 || oLevels.length < 2) throw new Error('كل متغير يحتاج مستويين على الأقل.');
  const table = gLevels.map((g) => oLevels.map((o) =>
    rows().filter((r) => String(r[group]) === String(g) && String(r[outcome]) === String(o)).length));
  const testEl = $('fCatTest');
  const testChoice = testEl && testEl.value ? testEl.value : 'auto';  // auto | chisq | fisher
  const chi = S.chiSquare(table);
  const is2x2 = gLevels.length === 2 && oLevels.length === 2;
  let html = '<div class="table-scroll"><table class="table"><thead><tr><th>' + esc(group) + ' \\ ' + esc(outcome) + '</th>' +
    oLevels.map((o) => `<th>${esc(o)}</th>`).join('') + '</tr></thead><tbody>' +
    table.map((rowArr, i) => {
      const tot = rowArr.reduce((a, b) => a + b, 0);
      return `<tr><td><strong>${esc(gLevels[i])}</strong> (n=${tot})</td>` +
        rowArr.map((n) => `<td class="num-cell">${n} (${tot ? fmt(100 * n / tot, 1) : '—'}%)</td>`).join('') + '</tr>';
    }).join('') + '</tbody></table></div>';
  const csvRows = [];
  let rCode = `# جدول تقاطعي وChi-square\ntab <- table(data$${rName(group)}, data$${rName(outcome)})\nprint(tab)\nchisq.test(tab, correct = FALSE)`;
  let exact = null, exactUsed = false;

  if (is2x2) {
    // event = last outcome level (e.g. 1, Yes, Treatment)
    const t2 = [[table[0][1], table[0][0]], [table[1][1], table[1][0]]];
    const fisher = S.fisherExact2x2(t2);
    const eff = S.effect2x2(t2);
    exact = { p: fisher.p, method: 'exact', test: 'Fisher exact (2x2)' };
    exactUsed = testChoice === 'fisher' || (testChoice === 'auto' && chi.minExpected < 5);
    html += `<p${exactUsed ? ' class="hint"' : ''}><strong>Chi-square:</strong> χ²(${chi.df}) = ${fmt(chi.statistic)}، ${pText(chi.p)}${exactUsed ? ' <em>(مرجعي — غير مستخدم؛ الخلايا صغيرة)</em>' : ''} · Cramér V = ${fmt(chi.cramersV)} · n = ${chi.n}</p>`;
    html += `<p${exactUsed ? ' class="chosen-test"' : ''}><strong>Fisher exact (2×2):</strong> ${pText(fisher.p)}${exactUsed ? ' ✔ (المُستخدم في الحكم والتقرير وCSV)' : ' (بديل)'} · OR = ${fmt(eff.oddsRatio)} (95% CI: ${fmtCI(eff.oddsRatioCI95)})</p>
      <p>نسبة ${esc(oLevels[1])}: ${esc(gLevels[0])} = ${fmt(100 * eff.risk1, 1)}% مقابل ${esc(gLevels[1])} = ${fmt(100 * eff.risk2, 1)}% ·
      فرق النسب = ${fmt(100 * eff.riskDiff, 1)} نقطة مئوية (95% CI: ${fmt(100 * eff.riskDiffCI95[0], 1)} إلى ${fmt(100 * eff.riskDiffCI95[1], 1)}) ·
      RR = ${fmt(eff.riskRatio)} (95% CI: ${fmtCI(eff.riskRatioCI95)})</p>`;
    if (chi.minExpected < 5) html += `<p class="warn">تحذير: أصغر عدد متوقع = ${fmt(chi.minExpected, 2)} (&lt; 5)؛ تقريب Chi-square غير موثوق في هذا الجدول، لذا يُعتمد Fisher exact.</p>`;
    csvRows.push(['Chi-square', outcome, group, chi.n, `chi2=${fmt(chi.statistic)}`, `df=${chi.df}`, chi.p, '', `Cramers V=${fmt(chi.cramersV)}`]);
    csvRows.push(['Fisher exact (2x2)' + (exactUsed ? ' (used)' : ''), outcome, group, chi.n, '', '', fisher.p,
      `OR=${fmt(eff.oddsRatio)} (95% CI ${fmtCI(eff.oddsRatioCI95)}); RR=${fmt(eff.riskRatio)} (95% CI ${fmtCI(eff.riskRatioCI95)})`, '']);
    rCode += `\nfisher.test(tab)  # للجدول 2x2`;
  } else {
    const wantExact = testChoice === 'fisher' || (testChoice === 'auto' && chi.minExpected < 5);
    if (wantExact) {
      exact = S.fisherFreemanHalton(table);
      exactUsed = true;
    }
    html += `<p${exactUsed ? ' class="hint"' : ''}><strong>Chi-square:</strong> χ²(${chi.df}) = ${fmt(chi.statistic)}، ${pText(chi.p)}${exactUsed ? ' <em>(مرجعي — غير مستخدم)</em>' : ''} · Cramér V = ${fmt(chi.cramersV)} · n = ${chi.n}</p>`;
    if (exact) {
      const exactNote = exact.method === 'monte-carlo'
        ? `Monte Carlo بـ ${Number(exact.replications).toLocaleString('en-GB')} تكرار وseed ثابت ${exact.seed} (تجاوز حد التعداد الدقيق)`
        : `تعداد دقيق لـ ${Number(exact.tablesEnumerated).toLocaleString('en-GB')} جدول بحدود الجدول الثابتة`;
      html += `<p class="chosen-test"><strong>Fisher–Freeman–Halton exact:</strong> ${pText(exact.p)} ✔ (المُستخدم في الحكم والتقرير وCSV) · ${exactNote}${exact.standardError !== undefined ? ` · SE = ${fmt(exact.standardError, 4)}` : ''}</p>`;
    }
    if (chi.minExpected < 5) {
      html += `<p class="warn">تحذير: أصغر عدد متوقع = ${fmt(chi.minExpected, 2)} (&lt; 5) في ${countSmallCells(chi.expected)} خلية؛ تقريب Chi-square قد لا يكون موثوقًا في جدول ${gLevels.length}×${oLevels.length}، ولذلك ${exact ? 'يُعتمد Fisher–Freeman–Halton exact' : 'يُختار Fisher–Freeman–Halton exact من قائمة الاختبار'}.</p>`;
    }
    csvRows.push(['Chi-square', outcome, group, chi.n, `chi2=${fmt(chi.statistic)}`, `df=${chi.df}`, chi.p, `min expected=${fmt(chi.minExpected, 2)}`, `Cramers V=${fmt(chi.cramersV)}`]);
    if (exact) {
      csvRows.push(['Fisher-Freeman-Halton exact (' + (exact.method === 'monte-carlo'
        ? `Monte Carlo B=${exact.replications}, seed=${exact.seed}` : `exact, ${exact.tablesEnumerated} tables`) + (exactUsed ? ', used' : '') + ')',
      outcome, group, chi.n, '', '', exact.p, exact.standardError !== undefined ? `SE=${fmt(exact.standardError, 4)}` : '', '']);
    }
    rCode += `\nfisher.test(tab)  # Fisher-Freeman-Halton exact للجداول r x c`;
    if (exact && exact.method === 'monte-carlo') rCode += `\n# جدول كبير: R يحسبه بالـnetwork algorithm، أو بالمحاكاة:\n# fisher.test(tab, simulate.p.value = TRUE, B = 1e5)`;
  }

  /* Post-hoc pairwise comparisons after a significant omnibus test. */
  const pUsed = exactUsed && exact ? exact.p : chi.p;
  const postHoc = (gLevels.length > 2 || oLevels.length > 2)
    ? S.chiSquarePostHoc(table, gLevels, oLevels, { method: testChoice }) : null;
  let postHocShown = false;
  if (postHoc && postHoc.margin && pUsed < 0.05) {
    postHocShown = true;
    html += postHocHTML(postHoc, group, outcome);
    postHoc.pairs.forEach((pr) => {
      if (pr.skipped) return;
      csvRows.push([`Post-hoc pair (${postHoc.margin === 'rows' ? 'groups' : 'outcome levels'})`, outcome, `${pr.a} - ${pr.b}`, pr.n,
        `chi2=${fmt(pr.statistic)}`, `df=${pr.df}`, pr.pRaw,
        `test=${pr.testUsed}; chi-square p=${fmt(pr.pChiSquare)}${pr.exact ? `; exact p=${fmt(pr.exact.p)}${pr.exact.method === 'monte-carlo' ? ' (MC)' : ''}` : ''}; Holm=${fmt(pr.pHolm)}; Bonferroni=${fmt(pr.pBonferroni)}`,
        pr.smallCells ? 'small expected counts - exact test' : '']);
    });
    rCode += postHocRCode(postHoc);
  } else if (postHoc && postHoc.margin) {
    html += `<p class="hint">لم تُشغَّل المقارنات البعدية: الاختبار الكلي غير دال (${pText(pUsed)} ≥ 0.05)؛ المقارنات الزوجية بعد نتيجة غير دالة تزيد الإنذارات الكاذبة.</p>`;
  }

  html += `<p class="interp">${sigNote(pUsed)} النسب وفترات الثقة أهم للتفسير الإكلينيكي من قيمة p وحدها.</p>`;
  addResult(`مقارنة ${outcome} حسب ${group} (نسب)`, html, csvRows, rCode,
    { type: 'compareCategorical', outcome, group, test: exactUsed ? 'exact' : 'chi-square',
      exactMethod: exact ? exact.method : null,
      postHoc: postHocShown ? { margin: postHoc.margin, comparisons: postHoc.nComparisons } : null });
}
function runMultiGroup() {
  const outcome = $('fOutcome').value, group = $('fGroup').value;
  const groups = splitByGroup(outcome, group).filter((g) => g.values.length >= 2);
  if (groups.length < 3) throw new Error('هذا التحليل يحتاج 3 مجموعات على الأقل بها مشاهدتان فأكثر.');
  const a = S.anova(groups.map((g) => g.values));
  const k = S.kruskal(groups.map((g) => g.values));
  const tukey = S.tukeyHSD(groups.map((g) => g.values), groups.map((g) => String(g.level)));
  const dunn = S.dunnPosthoc(groups.map((g) => g.values), groups.map((g) => String(g.level)));
  let html = `<p>${groups.map((g, i) => `${esc(g.level)}: n=${a.groupNs[i]}، mean=${fmt(a.groupMeans[i])}، median=${fmt(k.groupMedians[i])}`).join(' · ')}</p>
    <p><strong>One-way ANOVA:</strong> F(${a.df1}, ${a.df2}) = ${fmt(a.statistic)}، ${pText(a.p)} · η² = ${fmt(a.etaSquared)}</p>
    <p><strong>Kruskal-Wallis:</strong> H(${k.df}) = ${fmt(k.statistic)}، ${pText(k.p)} · ε² = ${fmt(k.epsilonSquared)}</p>
    <p><strong>Post-hoc ANOVA — Tukey HSD:</strong></p><ul>${tukey.comparisons.map((c) => `<li>${esc(c.pair[1])} − ${esc(c.pair[0])}: فرق=${fmt(c.difference)} (95% CI ${fmtCI(c.ci95)})، adjusted ${pText(c.pAdjusted)}</li>`).join('')}</ul>
    <p><strong>Post-hoc Kruskal — Dunn + Holm:</strong></p><ul>${dunn.comparisons.map((c) => `<li>${esc(c.pair[1])} مقابل ${esc(c.pair[0])}: z=${fmt(c.statistic)}، Holm-adjusted ${pText(c.pAdjusted)}</li>`).join('')}</ul>
    <p class="interp">${sigNote(a.p)} إن كان التوزيع ملتويًا أو المتغير ترتيبيًا فاعتمدي Kruskal-Wallis وDunn. قيم post-hoc مصححة للمقارنات المتعددة.</p>`;
  addResult(`مقارنة ${outcome} بين مجموعات ${group}`, html, [
    ['One-way ANOVA', outcome, group, a.groupNs.reduce((x, y) => x + y, 0), `F=${fmt(a.statistic)}`, `df=${a.df1},${a.df2}`, a.p, '', `eta2=${fmt(a.etaSquared)}`],
    ['Kruskal-Wallis', outcome, group, k.groupNs.reduce((x, y) => x + y, 0), `H=${fmt(k.statistic)}`, `df=${k.df}`, k.p, '', `epsilon2=${fmt(k.epsilonSquared)}`],
    ...tukey.comparisons.map((c) => ['Tukey HSD', outcome, `${c.pair[1]} - ${c.pair[0]}`, a.groupNs.reduce((x, y) => x + y, 0), `q=${fmt(c.statistic)}`, `df=${tukey.df}`, c.pAdjusted, `difference=${fmt(c.difference)} (95% CI ${fmtCI(c.ci95)})`, '']),
    ...dunn.comparisons.map((c) => ['Dunn post-hoc (Holm)', outcome, `${c.pair[1]} vs ${c.pair[0]}`, k.groupNs.reduce((x, y) => x + y, 0), `z=${fmt(c.statistic)}`, '', c.pAdjusted, `unadjusted p=${fmt(c.p)}`, '']),
  ], `# مقارنة أكثر من مجموعتين مع post-hoc\nfit <- aov(${rName(outcome)} ~ factor(${rName(group)}), data = data)\nsummary(fit)\nTukeyHSD(fit)\nkruskal.test(${rName(outcome)} ~ factor(${rName(group)}), data = data)\n# Dunn-Holm: install.packages("FSA"); FSA::dunnTest(${rName(outcome)} ~ factor(${rName(group)}), data = data, method = "holm")`,
  { type: 'multiGroup', outcome, group });
}
function pairedArrays(a, b) {
  const x = [], y = [];
  for (const r of rows()) { const u = toNum(r[a]), v = toNum(r[b]); if (u !== null && v !== null) { x.push(u); y.push(v); } }
  return [x, y];
}
function runCorrelation() {
  const xCol = $('fX').value, yCol = $('fY').value;
  if (xCol === yCol) throw new Error('اختاري متغيرين مختلفين.');
  const [x, y] = pairedArrays(xCol, yCol);
  if (x.length < 4) throw new Error('أزواج مكتملة أقل من 4.');
  const p = S.pearson(x, y), s = S.spearman(x, y);
  const html = scatterSVG(`${yCol} مقابل ${xCol} (n=${p.n})`, x, y, xCol, yCol, 'color') + `<p>n = ${p.n} زوج مكتمل</p>
    <p><strong>Pearson:</strong> r = ${fmt(p.r)} (95% CI: ${fmtCI(p.ci95)})، t(${p.df}) = ${fmt(p.statistic)}، ${pText(p.p)}</p>
    <p><strong>Spearman:</strong> ρ = ${fmt(s.rho)}، ${pText(s.p)}</p>
    <p class="interp">${sigNote(p.p)} الارتباط لا يعني سببية، وافحصي الرسم الانتشاري والقيم الشاذة قبل التفسير.</p>`;
  addResult(`ارتباط ${xCol} و${yCol}`, html, [
    ['Pearson', xCol, yCol, p.n, `r=${fmt(p.r)}`, `df=${p.df}`, p.p, `95% CI ${fmtCI(p.ci95)}`, ''],
    ['Spearman', xCol, yCol, s.n, `rho=${fmt(s.rho)}`, `df=${s.df}`, s.p, '', ''],
  ], `# ارتباط ورسم انتشاري\ncor.test(data$${rName(xCol)}, data$${rName(yCol)}, method = "pearson")\ncor.test(data$${rName(xCol)}, data$${rName(yCol)}, method = "spearman")\nplot(data$${rName(xCol)}, data$${rName(yCol)}, xlab = "${xCol}", ylab = "${yCol}")\nabline(lm(${rName(yCol)} ~ ${rName(xCol)}, data = data))`,
  { type: 'correlation', x: xCol, y: yCol });
}
function runPaired() {
  const before = $('fBefore').value, after = $('fAfter').value;
  if (before === after) throw new Error('اختاري عمودين مختلفين.');
  const [b, a] = pairedArrays(before, after);
  if (b.length < 3) throw new Error('أزواج مكتملة أقل من 3.');
  const t = S.pairedT(b, a), w = S.wilcoxon(b, a);
  const html = `<p>n = ${t.n} زوج · متوسط قبل = ${fmt(S.mean(b))}، متوسط بعد = ${fmt(S.mean(a))}</p>
    <p><strong>Paired t-test:</strong> t(${t.df}) = ${fmt(t.statistic)}، ${pText(t.p)} ·
       متوسط الفرق (بعد − قبل) = ${fmt(t.meanDiff)} (95% CI: ${fmtCI(t.ci95)}) · Cohen dz = ${fmt(t.cohenDz)}</p>
    <p><strong>Wilcoxon signed-rank:</strong> W+ = ${fmt(w.statistic, 1)}، z = ${fmt(w.z)}، ${pText(w.p)} · rank-biserial r = ${fmt(w.rankBiserial)} (n غير صفري = ${w.n})</p>
    <p class="interp">${sigNote(t.p)} إن كانت الفروق ملتوية بشدة فاعتمدي Wilcoxon.</p>`;
  addResult(`قياس قبل/بعد: ${before} ← ${after}`, html, [
    ['Paired t-test', before, after, t.n, `t=${fmt(t.statistic)}`, `df=${t.df}`, t.p, `mean diff=${fmt(t.meanDiff)} (95% CI ${fmtCI(t.ci95)})`, `dz=${fmt(t.cohenDz)}`],
    ['Wilcoxon signed-rank', before, after, w.n, `W+=${fmt(w.statistic, 1)}`, `z=${fmt(w.z)}`, w.p, '', `r=${fmt(w.rankBiserial)}`],
  ], `# اختبار مزدوج قبل/بعد\nt.test(data$${rName(after)}, data$${rName(before)}, paired = TRUE)\nwilcox.test(data$${rName(after)}, data$${rName(before)}, paired = TRUE)`,
  { type: 'paired', before, after });
}

function kmSVG(curves) {
  const W = 680, H = 420, pad = 58;
  const maxT = Math.max(...curves.flatMap((c) => c.km.steps.map((st) => st.time)), 1);
  const X = (t) => pad + (W - pad * 2) * t / maxT;
  const Y = (v) => pad + (H - pad * 2) * (1 - v);
  const colors = ['#0b5563', '#b3541e', '#3d6b35', '#6b3fa0'];
  let paths = '', legend = '';
  curves.forEach((c, ci) => {
    let d = `M ${X(0)} ${Y(1)}`, prev = 1;
    for (const st of c.km.steps) {
      d += ` H ${X(st.time)} V ${Y(st.survival)}`;
      prev = st.survival;
    }
    d += ` H ${X(maxT)}`;
    paths += `<path d="${d}" fill="none" stroke="${colors[ci % colors.length]}" stroke-width="2.5"/>`;
    legend += `<text x="${pad + ci * 190}" y="${H - 14}" font-size="13" fill="${colors[ci % colors.length]}">■ ${esc(c.label)} (n=${c.km.n})</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Tahoma, sans-serif" role="img" aria-label="Kaplan-Meier curve">
    <text x="${W / 2}" y="28" text-anchor="middle" font-size="16" font-weight="bold" fill="#083f49">Kaplan-Meier survival curve</text>
    <line x1="${pad}" y1="${Y(0)}" x2="${W - pad}" y2="${Y(0)}" stroke="#5a6d70"/>
    <line x1="${pad}" y1="${Y(0)}" x2="${pad}" y2="${Y(1)}" stroke="#5a6d70"/>
    ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<text x="${pad - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="12">${v}</text><line x1="${pad}" y1="${Y(v)}" x2="${W - pad}" y2="${Y(v)}" stroke="#e3ebec"/>`).join('')}
    <text x="${W / 2}" y="${H - 34}" text-anchor="middle" font-size="13">الزمن · Time (max ${fmt(maxT, 1)})</text>
    ${paths}${legend}</svg>`;
}
function runSurvival() {
  const timeCol = $('fTime').value, eventCol = $('fEvent').value;
  const eventValue = $('fEventValue').value.trim();
  const groupCol = $('fGroup').value;
  if (!timeCol || !eventCol) throw new Error('اختاري عمودي الزمن والحدث.');
  if (eventValue === '') throw new Error('أدخلي قيمة الحدث كما هي في الملف، مثل 1.');
  const records = rows().map((r) => ({
    time: toNum(r[timeCol]),
    status: isMissing(r[eventCol]) ? null : (String(r[eventCol]) === eventValue ? 1 : 0),
    group: groupCol ? r[groupCol] : 'الكل',
  })).filter((r) => r.time !== null && r.status !== null && !isMissing(r.group));
  if (records.length < 3) throw new Error('مشاهدات بقاء مكتملة أقل من 3.');
  if (records.some((r) => r.time < 0)) throw new Error('توجد أزمنة سالبة؛ راجعي عمود الزمن.');
  if (!records.some((r) => r.status === 1)) throw new Error('لا أحداث بالقيمة المدخلة؛ تحققي من ترميز الحدث.');
  const levels = groupCol ? distinctValues(groupCol) : ['الكل'];
  const curves = levels.map((lv) => {
    const sub = records.filter((r) => String(r.group) === String(lv));
    return { label: String(lv), km: S.kaplanMeier(sub.map((r) => r.time), sub.map((r) => r.status)) };
  }).filter((c) => c.km.n > 0);
  let html = kmSVG(curves);
  html += '<div class="table-scroll"><table class="table"><thead><tr><th>المجموعة</th><th>n</th><th>أحداث</th><th>رقابة</th><th>Median survival</th></tr></thead><tbody>' +
    curves.map((c) => `<tr><td><strong>${esc(c.label)}</strong></td><td class="num-cell">${c.km.n}</td><td class="num-cell">${c.km.events}</td>
      <td class="num-cell">${c.km.censored}</td><td class="num-cell">${c.km.median === null ? 'لم يُبلغ · not reached' : fmt(c.km.median)}</td></tr>`).join('') +
    '</tbody></table></div>';
  for (const c of curves) {
    html += `<details><summary>جدول Kaplan-Meier — ${esc(c.label)}</summary><div class="table-scroll"><table class="table">
      <thead><tr><th>الزمن</th><th>At risk</th><th>أحداث</th><th>رقابة</th><th>S(t)</th><th>SE</th><th>95% CI</th></tr></thead><tbody>` +
      c.km.steps.map((st) => `<tr><td class="num-cell">${fmt(st.time)}</td><td class="num-cell">${st.atRisk}</td>
        <td class="num-cell">${st.events}</td><td class="num-cell">${st.censored}</td><td class="num-cell">${fmt(st.survival)}</td>
        <td class="num-cell">${fmt(st.se)}</td><td class="num-cell">${fmtCI(st.ci95)}</td></tr>`).join('') +
      '</tbody></table></div></details>';
  }
  const csvRows = curves.map((c) => ['Kaplan-Meier', timeCol, c.label, c.km.n,
    `events=${c.km.events}; censored=${c.km.censored}`, '', '',
    `median=${c.km.median === null ? 'not reached' : fmt(c.km.median)}`, '']);
  let logrank = null;
  if (groupCol && curves.length === 2) {
    logrank = S.logRank(records.map((r) => r.time), records.map((r) => r.status), records.map((r) => String(r.group)));
    html += `<p><strong>Log-rank test:</strong> χ²(1) = ${fmt(logrank.statistic)}، ${pText(logrank.p)} ·
      أحداث مشاهدة/متوقعة: ${logrank.groups.map((g) => `${esc(g.group)}: ${g.events}/${fmt(g.expected, 2)}`).join(' · ')}</p>`;
    csvRows.push(['Log-rank', timeCol, groupCol, records.length, `chi2=${fmt(logrank.statistic)}`, 'df=1', logrank.p, '', '']);
  } else if (groupCol) {
    html += '<p class="warn">Log-rank في هذه النسخة لمجموعتين فقط؛ عُرضت منحنيات Kaplan-Meier دون اختبار.</p>';
  }
  html += `<p class="interp">الحدث عُرّف بأن ${esc(eventCol)} = ${esc(eventValue)}، وغيره رقابة. يفترض التحليل أن الرقابة غير مرتبطة بخطر الحدث. للضبط بمتغيرات إضافية استخدمي Cox regression.</p>`;
  const rCode = `# تحليل بقاء Kaplan-Meier${logrank ? ' وlog-rank' : ''}\nlibrary(survival)\ndata$.statmed_event <- as.integer(as.character(data$${rName(eventCol)}) == "${eventValue.replace(/"/g, '')}")\n` +
    (groupCol
      ? `fit <- survfit(Surv(${rName(timeCol)}, .statmed_event) ~ ${rName(groupCol)}, data = data)\nprint(fit)\nplot(fit, xlab = "Time", ylab = "Survival probability")` +
        (logrank ? `\nsurvdiff(Surv(${rName(timeCol)}, .statmed_event) ~ ${rName(groupCol)}, data = data)  # log-rank` : '')
      : `fit <- survfit(Surv(${rName(timeCol)}, .statmed_event) ~ 1, data = data)\nprint(fit)\nplot(fit, xlab = "Time", ylab = "Survival probability")`);
  addResult(`Kaplan-Meier: ${timeCol} / ${eventCol}${groupCol ? ' حسب ' + groupCol : ''}`, html, csvRows, rCode,
    { type: 'survival', time: timeCol, event: eventCol, eventValue, group: groupCol || null });
}

function rName(col) { return /^[A-Za-z.][A-Za-z0-9._]*$/.test(col) ? col : '`' + col.replace(/`/g, '') + '`'; }

/* Regression design matrix with explicit predictors; identifiers never offered. */
function buildDesign(outcomeCol, predictorCols, logistic) {
  const oLevels = logistic ? distinctValues(outcomeCol) : null;
  if (logistic && oLevels.length !== 2) throw new Error(`الناتج ${outcomeCol} له ${oLevels.length} مستوى؛ الانحدار اللوجستي يحتاج مستويين بالضبط.`);
  const eventLevel = logistic ? oLevels[1] : null;
  const names = [], columns = []; // columns: {name, values per row or null}
  for (const col of predictorCols) {
    if (col === outcomeCol) continue;
    const type = state.varTypes[col];
    const levels = distinctValues(col);
    const allNumeric = rows().every((r) => isMissing(r[col]) || toNum(r[col]) !== null);
    if (['numeric', 'ordinal'].includes(type) || (type === 'binary' && allNumeric)) {
      names.push(col);
      columns.push(rows().map((r) => toNum(r[col])));
    } else {
      // categorical/binary text: dummy variables, first level = reference
      for (const lv of levels.slice(1)) {
        names.push(`${col} = ${lv} (ref: ${levels[0]})`);
        columns.push(rows().map((r) => isMissing(r[col]) ? null : (String(r[col]) === String(lv) ? 1 : 0)));
      }
    }
  }
  const X = [], y = [];
  rows().forEach((r, i) => {
    const yv = logistic ? (isMissing(r[outcomeCol]) ? null : (String(r[outcomeCol]) === String(eventLevel) ? 1 : 0)) : toNum(r[outcomeCol]);
    const xv = columns.map((c) => c[i]);
    if (yv !== null && xv.every((v) => v !== null)) { X.push(xv); y.push(yv); }
  });
  return { X, y, names, eventLevel };
}
function runRegression(logistic) {
  const outcome = $('fOutcome').value;
  const predictors = checkedValues('fPredictors').filter((c) => c !== outcome);
  if (!predictors.length) throw new Error('اختاري متنبئًا واحدًا على الأقل صراحة.');
  const { X, y, names, eventLevel } = buildDesign(outcome, predictors, logistic);
  if (X.length < names.length + 5) throw new Error(`مشاهدات مكتملة (${X.length}) قليلة جدًا لعدد المتنبئات (${names.length}).`);
  const res = logistic ? S.logisticRegression(X, y, names) : S.linearRegression(X, y, names);
  const title = logistic ? `انحدار لوجستي: ${outcome} = ${eventLevel}` : `انحدار خطي: ${outcome}`;
  let html = `<p>n المستخدم = ${res.n}` +
    (logistic ? ` · أحداث (${esc(eventLevel)}) = ${res.events} · تقارب: ${res.converged ? 'نعم' : 'لا'} (${res.iterations} تكرار)` : ` · R² = ${fmt(res.r2)} · adjusted R² = ${fmt(res.adjR2)} · residual SD = ${fmt(res.sigma)}`) + '</p>';
  html += modelWarningsHTML(res.warnings, logistic ? 'تحذيرات النموذج · Model warnings — logistic regression' : 'تحذيرات النموذج · Model warnings — linear regression');
  html += '<div class="table-scroll"><table class="table"><thead><tr><th>الحد</th><th>' +
    (logistic ? 'OR (95% CI)' : 'β (95% CI)') + '</th><th>p</th></tr></thead><tbody>' +
    res.coefficients.map((c) => `<tr><td>${esc(c.name)}</td><td class="num-cell">${logistic
      ? `${fmt(c.or)} (${fmtCI(c.ci95)})` : `${fmt(c.beta)} (${fmtCI(c.ci95)})`}</td>
      <td class="num-cell">${fmtP(c.p)}</td></tr>`).join('') + '</tbody></table></div>';
  html += `<p class="interp">المعاملات ارتباطات معدّلة بالمتنبئات المختارة فقط، ولا تثبت سببية. ${logistic
    ? 'تحققي من عدد الأحداث لكل متنبئ ومن عدم وجود separation قبل التفسير.' : 'افحصي البواقي والخطية والقيم المؤثرة قبل التفسير.'}</p>`;
  const formula = `${rName(outcome)} ~ ${predictors.map((p) => ['categorical'].includes(state.varTypes[p]) || (state.varTypes[p] === 'binary' && rows().some((r) => !isMissing(r[p]) && toNum(r[p]) === null)) ? `factor(${rName(p)})` : rName(p)).join(' + ')}`;
  const rCode = logistic
    ? `# انحدار لوجستي — الناتج الثنائي كما هو في الملف (تحققي من ترميز الحدث)\nmodel <- glm(${formula}, data = data, family = binomial)\nsummary(model)\nexp(cbind(OR = coef(model), confint(model)))`
    : `# انحدار خطي\nmodel <- lm(${formula}, data = data)\nsummary(model)\nconfint(model)`;
  addResult(title, html, res.coefficients.map((c) => [
    logistic ? 'Logistic regression' : 'Linear regression', outcome, c.name, res.n,
    logistic ? `OR=${fmt(c.or)}` : `beta=${fmt(c.beta)}`, '', c.p, `95% CI ${fmtCI(c.ci95)}`, '']),
    rCode, { type: logistic ? 'logistic' : 'linear', outcome, predictors, eventLevel,
      warnings: res.warnings || [], converged: res.converged });
}

/* ---------- v1.2 expanded analyses + Cox ---------- */
function binaryValue(v, eventValue) {
  return isMissing(v) ? null : (String(v) === String(eventValue) ? 1 : 0);
}
function runOneSample() {
  const col = $('fOutcome').value, mu = Number($('fMu').value);
  const vals = numericValues(col);
  if (vals.length < 3) throw new Error('قيم رقمية أقل من 3.');
  const t = S.oneSampleT(vals, mu), w = S.wilcoxonOneSample(vals, mu);
  const html = `<p>n=${t.n} · mean (SD)=${fmt(t.mean)} (${fmt(t.sd)}) · median=${fmt(w.median)} · القيمة المرجعية=${fmt(mu)}</p>
    <p><strong>One-sample t:</strong> t(${t.df})=${fmt(t.statistic)}، ${pText(t.p)} · mean 95% CI ${fmtCI(t.ci95)} · Cohen d=${fmt(t.cohenD)}</p>
    <p><strong>Wilcoxon signed-rank:</strong> W+=${fmt(w.statistic, 1)}، z=${fmt(w.z)}، ${pText(w.p)} · rank-biserial r=${fmt(w.rankBiserial)} (n غير صفري=${w.n})</p>
    <p class="interp">${sigNote(t.p)} اختاري t عند تقارب التوزيع الطبيعي وWilcoxon عند الالتواء/الترتيبية.</p>`;
  addResult(`عينة واحدة: ${col} ضد ${mu}`, html, [
    ['One-sample t-test', col, `mu=${mu}`, t.n, `t=${fmt(t.statistic)}`, `df=${t.df}`, t.p, `mean=${fmt(t.mean)} (95% CI ${fmtCI(t.ci95)})`, `d=${fmt(t.cohenD)}`],
    ['Wilcoxon signed-rank (one sample)', col, `mu=${mu}`, w.n, `W+=${fmt(w.statistic, 1)}`, `z=${fmt(w.z)}`, w.p, `median=${fmt(w.median)}`, `r=${fmt(w.rankBiserial)}`],
  ], `# عينة واحدة ضد قيمة مرجعية\nt.test(data$${rName(col)}, mu = ${mu})\nwilcox.test(data$${rName(col)}, mu = ${mu})`,
  { type: 'oneSample', outcome: col, mu });
}
function runOneProportion() {
  const col = $('fOutcome').value, eventValue = $('fEventValue').value.trim();
  const p0 = Number($('fP0').value);
  const vals = colValues(col).filter((v) => !isMissing(v));
  const successes = vals.filter((v) => String(v) === eventValue).length;
  if (!vals.length || !eventValue) throw new Error('اختاري عمودًا وقيمة حدث صالحة.');
  const r = S.oneProportion(successes, vals.length, p0);
  const html = `<p>${esc(eventValue)}: ${successes}/${vals.length} = ${fmt(100 * r.proportion, 1)}% · النسبة المرجعية=${fmt(100 * p0, 1)}%</p>
    <p><strong>Exact binomial test:</strong> ${pText(r.p)} · Cohen h=${fmt(r.cohenH)}</p>
    <p>Wilson 95% CI: ${fmt(100 * r.wilsonCI95[0], 1)}% إلى ${fmt(100 * r.wilsonCI95[1], 1)}% · Clopper-Pearson exact 95% CI: ${fmt(100 * r.clopperPearsonCI95[0], 1)}% إلى ${fmt(100 * r.clopperPearsonCI95[1], 1)}%</p>
    <p class="interp">${sigNote(r.p)}</p>`;
  addResult(`نسبة واحدة: ${col} = ${eventValue}`, html, [
    ['Exact binomial test', col, eventValue, r.n, `successes=${successes}`, '', r.p,
     `proportion=${fmt(r.proportion)}; Wilson 95% CI ${fmtCI(r.wilsonCI95)}; exact 95% CI ${fmtCI(r.clopperPearsonCI95)}`, `h=${fmt(r.cohenH)}`],
  ], `# نسبة واحدة\nbinom.test(${successes}, ${vals.length}, p = ${p0})`,
  { type: 'oneProportion', outcome: col, eventValue, p0 });
}
function runMcNemar() {
  const before = $('fBefore').value, after = $('fAfter').value;
  const eventValue = $('fEventValue').value.trim();
  if (before === after) throw new Error('اختاري عمودين مختلفين.');
  const table = [[0, 0], [0, 0]];
  rows().forEach((r) => {
    const b = binaryValue(r[before], eventValue), a = binaryValue(r[after], eventValue);
    if (b !== null && a !== null) table[b][a]++;
  });
  const r = S.mcnemar(table);
  const html = `<div class="table-scroll"><table class="table"><thead><tr><th></th><th>بعد: لا</th><th>بعد: ${esc(eventValue)}</th></tr></thead>
    <tbody><tr><td><strong>قبل: لا</strong></td><td class="num-cell">${table[0][0]}</td><td class="num-cell">${table[0][1]}</td></tr>
    <tr><td><strong>قبل: ${esc(eventValue)}</strong></td><td class="num-cell">${table[1][0]}</td><td class="num-cell">${table[1][1]}</td></tr></tbody></table></div>
    <p>n=${r.n} زوج · أزواج مختلفة discordant=${r.discordant}</p>
    <p><strong>McNemar exact:</strong> ${pText(r.exactP)} · asymptotic χ²(1)=${fmt(r.statistic)}، ${pText(r.p)} · مع تصحيح استمرارية χ²=${fmt(r.statisticCorrected)}، ${pText(r.pCorrected)}</p>
    <p>Odds ratio للأزواج المختلفة=${fmt(r.oddsRatio)} (95% CI ${fmtCI(r.oddsRatioCI95)})</p>
    <p class="interp">${sigNote(r.exactP)} عند قلة الأزواج المختلفة يُفضَّل exact p.</p>`;
  addResult(`McNemar: ${before} ← ${after}`, html, [
    ['McNemar exact', before, after, r.n, `discordant=${r.discordant}`, '', r.exactP, `OR=${fmt(r.oddsRatio)} (95% CI ${fmtCI(r.oddsRatioCI95)})`, ''],
    ['McNemar asymptotic', before, after, r.n, `chi2=${fmt(r.statistic)}`, 'df=1', r.p, '', ''],
  ], `# McNemar\ntab <- table(data$${rName(before)}, data$${rName(after)})\nprint(tab)\nmcnemar.test(tab, correct = FALSE)\nbinom.test(min(tab[1,2], tab[2,1]), tab[1,2] + tab[2,1], p = 0.5)  # exact`,
  { type: 'mcnemar', before, after, eventValue });
}
function runRepeated() {
  const cols = checkedValues('fMeasures');
  const kind = $('fRepeatedKind').value;
  const eventValue = $('fEventValue') ? $('fEventValue').value.trim() : '1';
  if (cols.length < 2) throw new Error('اختاري قياسين متكررين على الأقل.');
  const matrix = rows().map((r) => cols.map((c) => kind === 'binary'
    ? binaryValue(r[c], eventValue) : toNum(r[c])));
  const complete = matrix.filter((r) => r.every((v) => v !== null));
  if (complete.length < 3) throw new Error('حالات مكتملة أقل من 3.');
  if (kind === 'binary') {
    if (cols.length < 3) throw new Error('لقياسين ثنائيين استخدمي McNemar؛ Cochran Q لثلاثة قياسات فأكثر.');
    const q = S.cochranQ(complete);
    const html = `<p>n=${q.n} حالة مكتملة · نسب الحدث: ${cols.map((c, i) => `${esc(c)}=${fmt(100 * q.proportions[i], 1)}%`).join(' · ')}</p>
      <p><strong>Cochran Q:</strong> Q(${q.df})=${fmt(q.statistic)}، ${pText(q.p)}</p>
      <p class="interp">${sigNote(q.p)} المقارنات الزوجية اللاحقة تحتاج تصحيحًا للمقارنات المتعددة.</p>`;
    addResult(`Cochran Q: ${cols.join('، ')}`, html, [
      ['Cochran Q', cols.join('+'), '', q.n, `Q=${fmt(q.statistic)}`, `df=${q.df}`, q.p, q.proportions.map((p) => fmt(p)).join(';'), ''],
    ], `# Cochran Q (يحتاج حزمة RVAideMemoire أو DescTools)\n# install.packages("DescTools")\nDescTools::CochranQTest(as.matrix(data[, c(${cols.map((c) => `"${c}"`).join(', ')})]))`,
    { type: 'repeated', kind, measures: cols, eventValue });
    return;
  }
  const rm = S.repeatedMeasuresANOVA(complete);
  const fr = S.friedman(complete);
  const posthoc = fr.posthoc.map((x) => `<li>${esc(cols[x.pair[1]])} مقابل ${esc(cols[x.pair[0]])}: Wilcoxon ${pText(x.p)}، Holm-adjusted ${pText(x.pAdjusted)}، rank-biserial r=${fmt(x.rankBiserial)}</li>`).join('');
  let html = lineChartSVG(`متوسط القياسات المتكررة (n=${rm.n})`, cols,
    [{ label: 'المتوسط · Mean', values: rm.conditionMeans }], 'المتوسط · Mean', 'color');
  html += `<p>n=${rm.n} حالة مكتملة · المتوسطات: ${cols.map((c, i) => `${esc(c)}=${fmt(rm.conditionMeans[i])}`).join(' · ')}</p>
    <p><strong>Repeated-measures ANOVA:</strong> F(${rm.df1}, ${rm.df2})=${fmt(rm.statistic)}، ${pText(rm.p)} · partial η²=${fmt(rm.partialEtaSquared)}</p>
    <p>Sphericity: Mauchly W=${fmt(rm.sphericity.mauchlyW)}، ${pText(rm.sphericity.p)} · Greenhouse-Geisser ε=${fmt(rm.sphericity.greenhouseGeisserEpsilon)}، F(${fmt(rm.sphericity.df1Corrected, 2)}, ${fmt(rm.sphericity.df2Corrected, 2)})، ${pText(rm.sphericity.pCorrected)}</p>
    <p><strong>Friedman:</strong> χ²(${fr.df})=${fmt(fr.statistic)}، ${pText(fr.p)} · Kendall W=${fmt(fr.kendallW)} · mean ranks: ${fr.meanRanks.map((v) => fmt(v, 2)).join('، ')}</p>
    <p><strong>Post-hoc بعد Friedman (Wilcoxon + Holm):</strong></p><ul>${posthoc}</ul>`;
  (rm.warnings || []).forEach((w) => { html += `<p class="warn">⚠️ ${esc(w)}</p>`; });
  html += `<p class="interp">استخدمي Greenhouse-Geisser عند انتهاك sphericity، وFriedman عند الالتواء/الترتيبية. الحالات غير المكتملة استُبعدت.</p>`;
  const csvRows = [
    ['Repeated-measures ANOVA', cols.join('+'), '', rm.n, `F=${fmt(rm.statistic)}`, `df=${rm.df1},${rm.df2}`, rm.p, `GG p=${fmt(rm.sphericity.pCorrected)}`, `partial eta2=${fmt(rm.partialEtaSquared)}`],
    ['Friedman', cols.join('+'), '', fr.n, `chi2=${fmt(fr.statistic)}`, `df=${fr.df}`, fr.p, '', `Kendall W=${fmt(fr.kendallW)}`],
    ...fr.posthoc.map((x) => ['Friedman post-hoc Wilcoxon (Holm)', cols[x.pair[0]], cols[x.pair[1]], fr.n, `W+=${fmt(x.statistic, 1)}`, `z=${fmt(x.z)}`, x.pAdjusted, `unadjusted p=${fmt(x.p)}`, `r=${fmt(x.rankBiserial)}`]),
  ];
  const longCode = cols.map((c, i) => `data.frame(id = seq_len(nrow(data)), time = "${c}", y = data$${rName(c)})`).join(',\n  ');
  addResult(`قياسات متكررة: ${cols.join('، ')}`, html, csvRows,
    `# قياسات متكررة: تحويل لصيغة طويلة ثم RM-ANOVA وFriedman\nlong_data <- rbind(\n  ${longCode}\n)\nlong_data <- na.omit(long_data)\nsummary(aov(y ~ time + Error(id/time), data = long_data))\nfriedman.test(y ~ time | id, data = long_data)\n# Mauchly/Greenhouse-Geisser: افحصي نموذجًا مختلطًا أو حزمة afex عند الحاجة`,
    { type: 'repeated', kind, measures: cols });
}
function runTwoWay() {
  const outcome = $('fOutcome').value, a = $('fFactorA').value, b = $('fFactorB').value;
  if (a === b || outcome === a || outcome === b) throw new Error('اختاري ناتجًا وعاملين مختلفين.');
  const r = S.twoWayANOVA(colValues(outcome).map(toNum), colValues(a), colValues(b), [a, b]);
  let html = `<p>n=${r.n} · Type II sums of squares · residual df=${r.dfResidual}</p>
    <div class="table-scroll"><table class="table"><thead><tr><th>المصدر</th><th>SS</th><th>df</th><th>F</th><th>p</th><th>partial η²</th></tr></thead><tbody>` +
    r.effects.map((e) => `<tr><td>${esc(e.term)}</td><td class="num-cell">${fmt(e.ss)}</td><td class="num-cell">${e.df}</td><td class="num-cell">${fmt(e.statistic)}</td><td class="num-cell">${fmtP(e.p)}</td><td class="num-cell">${fmt(e.partialEtaSquared)}</td></tr>`).join('') +
    '</tbody></table></div><p>متوسطات الخلايا: ' +
    r.cellMeans.map((c) => `${esc(c.a)}×${esc(c.b)}: ${fmt(c.mean)} (n=${c.n})`).join(' · ') + '</p>';
  r.warnings.forEach((w) => { html += `<p class="warn">⚠️ ${esc(w)}</p>`; });
  html += `<p class="interp">افحصي التفاعل أولًا؛ عند أهميته قد لا يلخص التأثير الرئيسي وحده النتائج.</p>`;
  addResult(`Two-way ANOVA: ${outcome} حسب ${a} و${b}`, html,
    r.effects.map((e) => ['Two-way ANOVA (Type II)', outcome, e.term, r.n, `F=${fmt(e.statistic)}`, `df=${e.df},${r.dfResidual}`, e.p, `SS=${fmt(e.ss)}`, `partial eta2=${fmt(e.partialEtaSquared)}`]),
    `# Two-way ANOVA (Type II)\n# install.packages("car")\nmodel <- lm(${rName(outcome)} ~ factor(${rName(a)}) * factor(${rName(b)}), data = data)\ncar::Anova(model, type = 2)\nsummary(model)`,
    { type: 'twoWay', outcome, factorA: a, factorB: b });
}
function runAncova() {
  const outcome = $('fOutcome').value, group = $('fGroup').value, covariate = $('fCovariate').value;
  if (new Set([outcome, group, covariate]).size < 3) throw new Error('اختاري ناتجًا ومجموعة وcovariate مختلفة.');
  const r = S.ancova(colValues(outcome).map(toNum), colValues(group), colValues(covariate).map(toNum), [group, covariate]);
  let html = `<p>n=${r.n} · متوسط covariate=${fmt(r.covariateMean)} · متوسطات معدلة: ` +
    r.adjustedMeans.map((m) => `${esc(m.group)}=${fmt(m.adjustedMean)} (n=${m.n})`).join(' · ') + '</p>' +
    `<div class="table-scroll"><table class="table"><thead><tr><th>المصدر</th><th>SS</th><th>df</th><th>F</th><th>p</th><th>partial η²</th></tr></thead><tbody>` +
    r.effects.map((e) => `<tr><td>${esc(e.term)}</td><td class="num-cell">${fmt(e.ss)}</td><td class="num-cell">${e.df}</td><td class="num-cell">${fmt(e.statistic)}</td><td class="num-cell">${fmtP(e.p)}</td><td class="num-cell">${fmt(e.partialEtaSquared)}</td></tr>`).join('') +
    `</tbody></table></div><p>معامل covariate: β=${fmt(r.covariateCoefficient.beta)} (95% CI ${fmtCI(r.covariateCoefficient.ci95)})، ${pText(r.covariateCoefficient.p)}</p>
    <p>تجانس الميول group×covariate: F(${r.slopeHomogeneity.df1}, ${r.slopeHomogeneity.df2})=${fmt(r.slopeHomogeneity.statistic)}، ${pText(r.slopeHomogeneity.p)}</p>`;
  r.warnings.forEach((w) => { html += `<p class="warn">⚠️ ${esc(w)}</p>`; });
  html += `<p class="interp">المتوسطات المعدلة عند متوسط covariate؛ افحصي الخطية وتجانس الميول والبواقي قبل التفسير.</p>`;
  addResult(`ANCOVA: ${outcome} حسب ${group} مع ضبط ${covariate}`, html,
    r.effects.map((e) => ['ANCOVA', outcome, e.term, r.n, `F=${fmt(e.statistic)}`, `df=${e.df},${r.dfResidual}`, e.p, `adjusted means=${r.adjustedMeans.map((m) => fmt(m.adjustedMean)).join(';')}`, `partial eta2=${fmt(e.partialEtaSquared)}`]),
    `# ANCOVA\nmodel <- lm(${rName(outcome)} ~ factor(${rName(group)}) + ${rName(covariate)}, data = data)\nsummary(model)\n# install.packages("car"); car::Anova(model, type = 2)\n# فحص تجانس الميول:\nsummary(lm(${rName(outcome)} ~ factor(${rName(group)}) * ${rName(covariate)}, data = data))`,
    { type: 'ancova', outcome, group, covariate });
}
function runROC() {
  const score = $('fScore').value, outcome = $('fOutcome').value;
  const eventValue = $('fEventValue').value.trim();
  const cutoffText = $('fCutoff').value.trim();
  const cutoff = cutoffText === '' ? null : Number(cutoffText);
  if (score === outcome) throw new Error('اختاري درجة وناتجًا مختلفين.');
  if (cutoffText !== '' && !Number.isFinite(cutoff)) throw new Error('cut-off يجب أن يكون رقمًا.');
  const scores = colValues(score).map(toNum);
  const outcomes = colValues(outcome).map((v) => binaryValue(v, eventValue));
  const r = S.rocAnalysis(scores, outcomes, cutoff);
  const m = r.cutoffMetrics, y = r.youden;
  let html = rocSVG(r, 'color');
  html += `<p>n=${r.n} · إيجابي=${r.nPositive} · سلبي=${r.nNegative} · <strong>AUC=${fmt(r.auc)}</strong> (DeLong 95% CI ${fmtCI(r.aucCI95)})، ${pText(r.aucP)} ضد 0.5</p>`;
  if (m) html += `<p>عند cut-off المختار ${fmt(m.cutoff)} (الدرجة ≥ cut-off إيجابية): sensitivity=${fmt(100 * m.sensitivity, 1)}%، specificity=${fmt(100 * m.specificity, 1)}%، PPV=${fmt(100 * m.ppv, 1)}%، NPV=${fmt(100 * m.npv, 1)}%، accuracy=${fmt(100 * m.accuracy, 1)}% (TP=${m.tp}, FP=${m.fp}, TN=${m.tn}, FN=${m.fn})</p>`;
  html += `<p>اقتراح Youden فقط: cut-off=${fmt(y.cutoff)}، sensitivity=${fmt(100 * y.sensitivity, 1)}%، specificity=${fmt(100 * y.specificity, 1)}%، J=${fmt(y.youdenJ)}</p>`;
  r.warnings.forEach((w) => { html += `<p class="warn">⚠️ ${esc(w)}</p>`; });
  const csvRows = [['ROC AUC', score, outcome, r.n, `AUC=${fmt(r.auc)}`, `SE=${fmt(r.aucSE)}`, r.aucP, `95% CI ${fmtCI(r.aucCI95)}`, '']];
  if (m) csvRows.push(['ROC cut-off metrics', score, `cutoff=${m.cutoff}`, r.n, '', '', '', `sens=${fmt(m.sensitivity)}; spec=${fmt(m.specificity)}; PPV=${fmt(m.ppv)}; NPV=${fmt(m.npv)}`, '']);
  csvRows.push(['ROC Youden suggestion', score, `cutoff=${y.cutoff}`, r.n, `J=${fmt(y.youdenJ)}`, '', '', `sens=${fmt(y.sensitivity)}; spec=${fmt(y.specificity)}`, '']);
  addResult(`ROC: ${score} للتنبؤ بـ ${outcome}=${eventValue}`, html, csvRows,
    `# ROC / AUC\n# install.packages("pROC")\nlibrary(pROC)\ndata$.statmed_event <- as.integer(as.character(data$${rName(outcome)}) == "${eventValue.replace(/"/g, '')}")\nroc_obj <- roc(data$.statmed_event, data$${rName(score)}, direction = "<")\nauc(roc_obj); ci.auc(roc_obj, method = "delong")\nplot(roc_obj)\n${m ? `coords(roc_obj, x = ${m.cutoff}, input = "threshold", ret = c("sensitivity", "specificity", "ppv", "npv"))` : '# اختاري cut-off سريريًا قبل حساب الحساسية والنوعية'}\ncoords(roc_obj, x = "best", best.method = "youden")  # اقتراح فقط`,
    { type: 'roc', score, outcome, eventValue, cutoff });
}
function runAgreement() {
  const kind = $('fAgreementKind').value;
  if (kind === 'kappa') {
    const a = $('fA').value, b = $('fB').value;
    if (a === b) throw new Error('اختاري مقيّمين/عمودين مختلفين.');
    const r = S.cohenKappa(colValues(a), colValues(b));
    const html = `<p>n=${r.n} زوج · اتفاق مشاهد=${fmt(100 * r.observedAgreement, 1)}% · متوقع بالصدفة=${fmt(100 * r.expectedAgreement, 1)}%</p>
      <p><strong>Cohen kappa=${fmt(r.kappa)}</strong> (95% CI ${fmtCI(r.ci95)})، z=${fmt(r.z)}، ${pText(r.p)}</p>
      <p class="interp">فسّري kappa مع انتشار الفئات ونسبة الاتفاق الخام؛ لا توجد عتبة عالمية للجودة.</p>`;
    addResult(`Cohen kappa: ${a} و${b}`, html, [
      ["Cohen's kappa", a, b, r.n, `kappa=${fmt(r.kappa)}`, `z=${fmt(r.z)}`, r.p, `95% CI ${fmtCI(r.ci95)}; agreement=${fmt(r.observedAgreement)}`, ''],
    ], `# Cohen kappa\n# install.packages("irr")\nirr::kappa2(data[, c("${a}", "${b}")])`,
    { type: 'agreement', kind, a, b });
  } else if (kind === 'icc') {
    const cols = checkedValues('fRaters');
    if (cols.length < 2) throw new Error('اختاري قياسين/مقيّمين على الأقل.');
    const matrix = rows().map((r) => cols.map((c) => toNum(r[c])));
    const r = S.icc(matrix);
    const html = `<p>n=${r.n} حالة مكتملة · k=${r.k} قياس/مقيّم</p>
      <p><strong>ICC(2,1) absolute agreement=${fmt(r.icc21Absolute)}</strong> · ICC(3,1) consistency=${fmt(r.icc31Consistency)} · ICC(1,1)=${fmt(r.icc11)}</p>
      <p>ICC(2,k)=${fmt(r.icc2kAbsolute)} · ICC(3,k)=${fmt(r.icc3kConsistency)} · F(${r.df1}, ${r.df2})=${fmt(r.statistic)}، ${pText(r.p)}</p>`;
    r.warnings.forEach((w) => { html += `<p class="warn">⚠️ ${esc(w)}</p>`; });
    addResult(`ICC: ${cols.join('، ')}`, html, [
      ['ICC(2,1) absolute', cols.join('+'), '', r.n, `ICC=${fmt(r.icc21Absolute)}`, `F df=${r.df1},${r.df2}`, r.p, '', ''],
      ['ICC(3,1) consistency', cols.join('+'), '', r.n, `ICC=${fmt(r.icc31Consistency)}`, '', '', '', ''],
    ], `# ICC\n# install.packages("irr")\nirr::icc(data[, c(${cols.map((c) => `"${c}"`).join(', ')})], model = "twoway", type = "agreement", unit = "single")`,
    { type: 'agreement', kind, raters: cols });
  } else {
    const a = $('fA').value, b = $('fB').value;
    if (a === b) throw new Error('اختاري طريقتين/عمودين مختلفين.');
    const [x, y] = pairedArrays(a, b);
    const r = S.blandAltman(x, y);
    let html = scatterSVG(`Bland-Altman: الفرق (${b} − ${a}) مقابل المتوسط (n=${r.n})`,
      r.means, r.differences, `متوسط ${a} و${b}`, `الفرق ${b} − ${a}`, 'color');
    html += `<p><strong>Bias=${fmt(r.bias)}</strong> (95% CI ${fmtCI(r.biasCI95)}) · SD للفروق=${fmt(r.sdDifference)}</p>
      <p>حدود الاتفاق 95%: ${fmt(r.limitsOfAgreement[0])} إلى ${fmt(r.limitsOfAgreement[1])} · CI للحد الأدنى ${fmtCI(r.lowerLimitCI95)} · CI للحد الأعلى ${fmtCI(r.upperLimitCI95)}</p>
      <p>ارتباط الفرق بالمتوسط (proportional bias): r=${fmt(r.proportionalBias.r)}، ${pText(r.proportionalBias.p)}</p>
      <p class="interp">الحكم على قبول حدود الاتفاق سريري/قياسي، لا إحصائي فقط.</p>`;
    addResult(`Bland-Altman: ${a} و${b}`, html, [
      ['Bland-Altman', a, b, r.n, `bias=${fmt(r.bias)}`, '', r.proportionalBias.p,
       `LoA ${fmtCI(r.limitsOfAgreement)}; bias 95% CI ${fmtCI(r.biasCI95)}`, `SD diff=${fmt(r.sdDifference)}`],
    ], `# Bland-Altman\ndiff_ba <- data$${rName(b)} - data$${rName(a)}\nmean_ba <- (data$${rName(b)} + data$${rName(a)}) / 2\nmean(diff_ba, na.rm = TRUE); sd(diff_ba, na.rm = TRUE)\nplot(mean_ba, diff_ba, xlab = "Mean", ylab = "Difference")\nabline(h = mean(diff_ba, na.rm = TRUE), col = "red")\nabline(h = mean(diff_ba, na.rm = TRUE) + c(-1.96, 1.96) * sd(diff_ba, na.rm = TRUE), lty = 2)`,
    { type: 'agreement', kind, a, b });
  }
}
function buildPredictorDesign(predictorCols, excludeCols) {
  const excluded = new Set(excludeCols || []);
  const names = [], columns = [];
  for (const col of predictorCols) {
    if (excluded.has(col)) continue;
    const type = state.varTypes[col];
    const levels = distinctValues(col);
    const allNumeric = rows().every((r) => isMissing(r[col]) || toNum(r[col]) !== null);
    if (['numeric', 'ordinal'].includes(type) || (type === 'binary' && allNumeric)) {
      names.push(col);
      columns.push(rows().map((r) => toNum(r[col])));
    } else {
      for (const lv of levels.slice(1)) {
        names.push(`${col} = ${lv} (ref: ${levels[0]})`);
        columns.push(rows().map((r) => isMissing(r[col]) ? null : (String(r[col]) === String(lv) ? 1 : 0)));
      }
    }
  }
  return { names, columns };
}
function runCox() {
  const timeCol = $('fTime').value, eventCol = $('fEvent').value;
  const eventValue = $('fEventValue').value.trim();
  const predictors = checkedValues('fPredictors').filter((c) => c !== timeCol && c !== eventCol);
  if (!timeCol || !eventCol || !eventValue) throw new Error('اختاري الزمن والحدث وقيمة الحدث.');
  if (!predictors.length) throw new Error('اختاري متنبئًا واحدًا على الأقل صراحة.');
  const { names, columns } = buildPredictorDesign(predictors, [timeCol, eventCol]);
  if (!names.length) throw new Error('لا متنبئات قابلة للترميز.');
  const X = [], times = [], status = [];
  rows().forEach((r, i) => {
    const t = toNum(r[timeCol]);
    const s = binaryValue(r[eventCol], eventValue);
    const x = columns.map((c) => c[i]);
    if (t !== null && s !== null && x.every((v) => v !== null)) {
      X.push(x); times.push(t); status.push(s);
    }
  });
  if (X.length < names.length + 5) throw new Error(`حالات مكتملة (${X.length}) قليلة جدًا لعدد حدود النموذج (${names.length}).`);
  const r = S.coxPH(X, times, status, names);
  let html = `<p>n=${r.n} حالة مكتملة · أحداث=${r.events} · رقابة=${r.censored} · Efron ties · تقارب: ${r.converged ? 'نعم' : 'لا'} (${r.iterations} تكرار)</p>` +
    modelWarningsHTML(r.warnings, 'تحذيرات النموذج · Model warnings — Cox proportional hazards') +
    `<div class="table-scroll"><table class="table"><thead><tr><th>الحد</th><th>HR (95% CI)</th><th>β (SE)</th><th>Wald p</th></tr></thead><tbody>` +
    r.coefficients.map((c) => `<tr><td>${esc(c.name)}</td><td class="num-cell">${fmt(c.hr)} (${fmtCI(c.ci95)})</td><td class="num-cell">${fmt(c.beta)} (${fmt(c.se)})</td><td class="num-cell">${fmtP(c.p)}</td></tr>`).join('') +
    `</tbody></table></div>
    <p>Likelihood-ratio χ²(${r.likelihoodRatio.df})=${fmt(r.likelihoodRatio.statistic)}، ${pText(r.likelihoodRatio.p)} · Score χ²(${r.score.df})=${fmt(r.score.statistic)}، ${pText(r.score.p)} · Wald χ²(${r.wald.df})=${fmt(r.wald.statistic)}، ${pText(r.wald.p)}</p>
    <p>Concordance=${fmt(r.concordance)} (${r.concordancePairs.comparable} زوج قابل للمقارنة)</p>
    <p>فحص proportional hazards (scaled Schoenfeld تقريبي): global χ²(${r.proportionalHazards.global.df})=${fmt(r.proportionalHazards.global.statistic)}، ${pText(r.proportionalHazards.global.p)} · ` +
    r.proportionalHazards.perCovariate.map((x) => `${esc(x.name)}: ρ=${fmt(x.rho)}، ${pText(x.p)}`).join(' · ') + '</p>';
  html += `<p class="interp">HR ارتباط معدّل بالمتنبئات المختارة، لا أثر سببي مثبت. راجعي الرقابة وproportional hazards والأحداث لكل متغير.</p>`;
  const formulaTerms = predictors.map((p) => ['categorical'].includes(state.varTypes[p]) ||
    (state.varTypes[p] === 'binary' && rows().some((row) => !isMissing(row[p]) && toNum(row[p]) === null))
    ? `factor(${rName(p)})` : rName(p)).join(' + ');
  addResult(`Cox regression: ${timeCol} / ${eventCol}=${eventValue}`, html,
    r.coefficients.map((c) => ['Cox proportional hazards (Efron)', timeCol, c.name, r.n,
      `HR=${fmt(c.hr)}`, `events=${r.events}`, c.p, `95% CI ${fmtCI(c.ci95)}; beta=${fmt(c.beta)}; SE=${fmt(c.se)}`,
      `concordance=${fmt(r.concordance)}`]),
    `# Cox proportional hazards (Efron ties)\nlibrary(survival)\ndata$.statmed_event <- as.integer(as.character(data$${rName(eventCol)}) == "${eventValue.replace(/"/g, '')}")\ncox_model <- coxph(Surv(${rName(timeCol)}, .statmed_event) ~ ${formulaTerms}, data = data, ties = "efron")\nsummary(cox_model)\ncox.zph(cox_model)  # فحص proportional hazards`,
    { type: 'cox', time: timeCol, event: eventCol, eventValue, predictors,
      warnings: r.warnings || [], converged: r.converged });
}


/* ---------- Questionnaire ---------- */
function setupQuestionnaireUI() {
  const cols = colsOfType(['numeric', 'ordinal']);
  $('questItems').innerHTML = cols.map((h) =>
    `<label><input type="checkbox" class="quest-item" value="${esc(h)}"> ${esc(h)}
     <span class="en">معكوس؟</span> <input type="checkbox" class="quest-reverse" value="${esc(h)}"></label>`).join('')
    || '<p class="hint">لا أعمدة رقمية/ترتيبية متاحة كبنود.</p>';
  const g = $('questGroup');
  if (g) g.innerHTML = '<option value="">— بدون مقارنة —</option>' +
    colsOfType(['categorical', 'binary']).map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('');
}
function parseDomains(text, selectedItems) {
  const domains = [];
  for (const line of String(text || '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const idx = line.indexOf(':');
    if (idx < 1) throw new Error(`صيغة مجال غير صحيحة: "${line}". استخدمي: الاسم: بند1, بند2`);
    const name = line.slice(0, idx).trim();
    const items = line.slice(idx + 1).split(',').map((x) => x.trim()).filter(Boolean);
    if (!items.length) throw new Error(`المجال ${name} بلا بنود.`);
    for (const it of items) if (!state.headers.includes(it)) throw new Error(`بند غير موجود في الملف: ${it}`);
    domains.push({ name, items });
  }
  return domains;
}
function scoreSummary(label, itemCols, matrixAll, itemIndex, reversed, min, max, policy, minProp, cutoffs) {
  const idx = itemCols.map((h) => itemIndex[h]);
  const matrix = matrixAll.map((row) => idx.map((i) => row[i]));
  const revIdx = itemCols.map((h, i) => reversed.has(h) ? i : -1).filter((i) => i >= 0);
  const scored = S.questionnaireScores(matrix, {
    reverseIndices: revIdx, min, max, missingPolicy: policy, minProportion: minProp,
  });
  const totals = scored.scores.map((x) => x.total).filter((v) => v !== null);
  const means = scored.scores.map((x) => x.mean).filter((v) => v !== null);
  const td = S.describeNumeric(totals), md = S.describeNumeric(means);
  let alpha = null, itemStats = null;
  const completeMatrix = matrix.map((row) => row.map((v, i) =>
    v !== null && revIdx.includes(i) ? min + max - v : v)).filter((row) => row.every((v) => v !== null));
  if (itemCols.length >= 2 && completeMatrix.length >= 3) {
    const res = S.cronbachAlpha(completeMatrix);
    alpha = res.alpha; itemStats = res.itemStats;
  }
  const cutoffRows = cutoffs.map((c) => {
    const n = totals.filter((v) => v >= c).length;
    return { cutoff: c, n, percent: totals.length ? 100 * n / totals.length : null };
  });
  return { label, items: itemCols, scored, totals, means, totalDesc: td, meanDesc: md,
    alpha, itemStats, alphaN: completeMatrix.length, cutoffRows };
}
function runQuestionnaire() {
  showError('questError', '');
  try {
    const items = [...document.querySelectorAll('.quest-item:checked')].map((i) => i.value);
    const reversed = new Set([...document.querySelectorAll('.quest-reverse:checked')].map((i) => i.value));
    const domains = parseDomains($('questDomains') ? $('questDomains').value : '', items);
    const allItems = [...new Set([...items, ...domains.flatMap((d) => d.items)])];
    if (allItems.length < 2) throw new Error('اختاري بندين على الأقل أو عرّفي مجالًا ببندين.');
    const min = $('questMin').value === '' ? null : Number($('questMin').value);
    const max = $('questMax').value === '' ? null : Number($('questMax').value);
    if (reversed.size && (min === null || max === null)) throw new Error('عكس البنود يحتاج إدخال حدي المقياس (الأدنى والأعلى).');
    const policy = $('questMissingPolicy') ? $('questMissingPolicy').value : 'complete';
    const minProp = ($('questMinProp') ? Number($('questMinProp').value) : 80) / 100;
    if (!(minProp > 0 && minProp <= 1)) throw new Error('أدنى نسبة بنود مجابة يجب أن تكون بين 1 و100%.');
    const cutoffs = ($('questCutoffs') ? $('questCutoffs').value : '').split(',')
      .map((x) => x.trim()).filter(Boolean).map(Number);
    if (cutoffs.some((c) => !Number.isFinite(c))) throw new Error('حدود القطع يجب أن تكون أرقامًا مفصولة بفواصل.');
    const itemIndex = {}; allItems.forEach((h, i) => { itemIndex[h] = i; });
    const matrixAll = rows().map((r) => allItems.map((h) => toNum(r[h])));
    const total = scoreSummary('المقياس الكلي', allItems, matrixAll, itemIndex, reversed, min, max, policy, minProp, cutoffs);
    if (total.scored.nScored < 3) throw new Error('مستجيبون بدرجات قابلة للحساب أقل من 3.');
    const domainResults = domains.map((d) =>
      scoreSummary(d.name, d.items, matrixAll, itemIndex, reversed, min, max, policy, minProp, []));
    const describeScore = (r) => `<p><strong>${esc(r.label)}</strong> (${r.items.length} بند: ${r.items.map(esc).join('، ')}) ·
      درجات محسوبة: ${r.scored.nScored}، مستبعدة: ${r.scored.nExcluded}` +
      (r.alpha !== null ? ` · <strong>Cronbach alpha = ${fmt(r.alpha)}</strong> (حالات مكتملة للثبات: ${r.alphaN})` : ' · alpha غير محسوب (بنود/حالات غير كافية)') + `<br>
      مجموع الدرجة: mean (SD) = ${fmt(r.totalDesc.mean)} (${fmt(r.totalDesc.sd)})، median [IQR] = ${fmt(r.totalDesc.median)} [${fmt(r.totalDesc.q1)}–${fmt(r.totalDesc.q3)}]، المدى ${fmt(r.totalDesc.min)}–${fmt(r.totalDesc.max)}<br>
      متوسط الدرجة: mean (SD) = ${fmt(r.meanDesc.mean)} (${fmt(r.meanDesc.sd)})</p>` +
      (r.cutoffRows.length ? '<p>حدود القطع (مجموع الدرجة ≥ الحد): ' +
        r.cutoffRows.map((c) => `${fmt(c.cutoff)}: ${c.n} (${fmt(c.percent, 1)}%)`).join(' · ') + '</p>' : '');
    let html = `<p>معالجة البنود المفقودة: ${policy === 'prorate'
      ? `prorating عند إجابة ${fmt(minProp * 100, 0)}% على الأقل من البنود (المجموع = متوسط المجاب × عدد البنود)`
      : 'حالات مكتملة فقط'}${reversed.size ? ` · بنود معكوسة: ${[...reversed].join('، ')} (مقياس ${min}–${max})` : ''}</p>`;
    html += describeScore(total);
    domainResults.forEach((r) => { html += describeScore(r); });
    if (total.itemStats) {
      html += '<div class="table-scroll"><table class="table"><thead><tr><th>البند</th><th>Mean (SD)</th><th>Corrected item-total r</th><th>Alpha if deleted</th></tr></thead><tbody>' +
        total.itemStats.map((s, i) => `<tr><td>${esc(allItems[i])}${reversed.has(allItems[i]) ? ' (معكوس)' : ''}</td>
          <td class="num-cell">${fmt(s.mean)} (${fmt(s.sd)})</td><td class="num-cell">${fmt(s.itemTotalCorrelation)}</td>
          <td class="num-cell">${s.alphaIfDeleted === null ? '—' : fmt(s.alphaIfDeleted)}</td></tr>`).join('') +
        '</tbody></table></div>';
    }
    // optional group comparison of total score (2 groups)
    const groupCol = $('questGroup') ? $('questGroup').value : '';
    if (groupCol) {
      const levels = distinctValues(groupCol);
      if (levels.length === 2) {
        const vals = levels.map((lv) => rows().map((r, i) =>
          String(r[groupCol]) === String(lv) ? total.scored.scores[i].total : null).filter((v) => v !== null));
        if (vals.every((v) => v.length >= 2)) {
          const w = S.welchT(vals[0], vals[1]), mw = S.mannWhitney(vals[0], vals[1]);
          html += `<p><strong>مقارنة مجموع الدرجة حسب ${esc(groupCol)}:</strong>
            ${esc(levels[0])} n=${w.n1} mean=${fmt(w.mean1)} · ${esc(levels[1])} n=${w.n2} mean=${fmt(w.mean2)}<br>
            Welch t(${fmt(w.df, 1)})=${fmt(w.statistic)}، ${pText(w.p)}، فرق=${fmt(w.meanDiff)} (95% CI ${fmtCI(w.ci95)})، d=${fmt(w.cohenD)} ·
            Mann-Whitney U=${fmt(mw.statistic, 1)}، ${pText(mw.p)}</p>`;
        }
      } else html += `<p class="warn">مقارنة الدرجات هنا لمجموعتين فقط؛ ${esc(groupCol)} له ${levels.length} مستوى.</p>`;
    }
    if ($('questDomainCorr') && $('questDomainCorr').checked && domainResults.length >= 2) {
      html += '<p><strong>ارتباطات درجات المجالات (Pearson/Spearman):</strong></p><ul>';
      for (let i = 0; i < domainResults.length; i++) for (let j = i + 1; j < domainResults.length; j++) {
        const pairs = domainResults[i].scored.scores.map((x, k) =>
          [x.total, domainResults[j].scored.scores[k].total]).filter(([a, b]) => a !== null && b !== null);
        if (pairs.length >= 4) {
          const pe = S.pearson(pairs.map((x) => x[0]), pairs.map((x) => x[1]));
          const sp = S.spearman(pairs.map((x) => x[0]), pairs.map((x) => x[1]));
          html += `<li>${esc(domainResults[i].label)} × ${esc(domainResults[j].label)}: n=${pe.n}، r=${fmt(pe.r)} (${pText(pe.p)})، ρ=${fmt(sp.rho)} (${pText(sp.p)})</li>`;
        }
      }
      html += '</ul>';
    }
    html += '<p class="interp">alpha وصف لاتساق البنود في هذه العينة، وليس دليلًا وحده على صدق الاستبيان. حدود القطع من إدخال المستخدم ولا يتحقق التطبيق من صحتها الإكلينيكية.</p>';
    const rItems = (cols) => `data[, c(${cols.map((h) => '"' + h + '"').join(', ')})]`;
    state.quest = { items: allItems, reversed: [...reversed], min, max, alpha: total.alpha,
      k: allItems.length, n: total.scored.nScored, domains, missingPolicy: policy, minProportion: minProp,
      cutoffs, group: groupCol || null, html,
      domainAlphas: domainResults.map((r) => ({ name: r.label, alpha: r.alpha, items: r.items })),
      rCode: `# ثبات ودرجات الاستبيان\nitems <- ${rItems(allItems)}` +
        (reversed.size ? `\n# عكس البنود على مقياس ${min}-${max}\n` + [...reversed].map((h) => `items$${rName(h)} <- ${min} + ${max} - items$${rName(h)}`).join('\n') : '') +
        `\npsych::alpha(items)\n# الدرجات: ${policy === 'prorate' ? `prorating عند إجابة ${minProp} على الأقل من البنود` : 'حالات مكتملة فقط'}\n` +
        (policy === 'prorate'
          ? `answered <- rowMeans(!is.na(items))\ntotal_score <- ifelse(answered >= ${minProp}, rowMeans(items, na.rm = TRUE) * ncol(items), NA)`
          : 'total_score <- rowSums(items)') +
        domains.map((d) => `\n# مجال ${d.name}\npsych::alpha(items[, c(${d.items.map((h) => '"' + h + '"').join(', ')})])`).join('') };
    $('questBox').innerHTML = `<article class="result"><h4>ثبات ودرجات الاستبيان</h4>${html}</article>`;
    audit('questionnaire_run', { items: allItems, domains: domains.map((d) => d.name),
      missingPolicy: policy, cutoffs, group: groupCol || null });
  } catch (err) { showError('questError', err.message || String(err)); }
}

/* ---------- Sample size ---------- */
function renderSSFields() {
  const type = $('ssType').value;
  const num = (id, label, val, step) => `<label>${label} <input type="number" id="${id}" value="${val}" step="${step || 'any'}" class="num"></label>`;
  let html = '';
  if (type === 'twoMeans') html = num('ssD', 'حجم التأثير Cohen d', 0.5, 0.1) + num('ssAlloc', 'نسبة التخصيص n2/n1 · Allocation', 1, 0.5);
  else if (type === 'pairedMeans') html = num('ssD', 'حجم التأثير Cohen dz (متوسط الفرق/SD الفروق)', 0.5, 0.1);
  else if (type === 'twoProps') html = num('ssP1', 'النسبة في المجموعة 1 · p1', 0.6, 0.05) + num('ssP2', 'النسبة في المجموعة 2 · p2', 0.4, 0.05) + num('ssAlloc', 'نسبة التخصيص n2/n1', 1, 0.5);
  else if (type === 'oneProp') html = num('ssP', 'النسبة المتوقعة · p', 0.5, 0.05) + num('ssPrec', 'الدقة ± · Precision', 0.05, 0.01);
  else if (type === 'correlation') html = num('ssR', 'الارتباط المتوقع r', 0.3, 0.05);
  else if (type === 'anova') html = num('ssF', 'حجم التأثير Cohen f', 0.25, 0.05) + num('ssGroups', 'عدد المجموعات · Groups', 3, 1);
  else if (type === 'survival') html = num('ssHR', 'Hazard ratio المتوقع', 0.5, 0.1) +
    num('ssEventProb', 'احتمال حدوث الحدث أثناء المتابعة · Event probability', 0.6, 0.05) +
    num('ssAlloc', 'نسبة التخصيص n2/n1', 1, 0.5);
  $('ssFields').innerHTML = html;
  $('ssPower').closest('label').style.display = type === 'oneProp' ? 'none' : '';
  if ($('ssSided')) $('ssSided').closest('label').style.display =
    ['oneProp', 'anova'].includes(type) ? 'none' : '';
}
function sampleSizeRCode(type, inputs) {
  const alt = inputs.sided === 'one' ? '"greater"' : '"two.sided"';
  if (type === 'twoMeans') return `# install.packages("pwr")
pwr::pwr.t.test(d = ${inputs.d}, sig.level = ${inputs.alpha}, power = ${inputs.power}, type = "two.sample", alternative = ${alt})`;
  if (type === 'pairedMeans') return `# install.packages("pwr")
pwr::pwr.t.test(d = ${inputs.d}, sig.level = ${inputs.alpha}, power = ${inputs.power}, type = "paired", alternative = ${alt})`;
  if (type === 'twoProps') return `# install.packages("pwr")
pwr::pwr.2p.test(h = pwr::ES.h(${inputs.p1}, ${inputs.p2}), sig.level = ${inputs.alpha}, power = ${inputs.power}, alternative = ${alt})`;
  if (type === 'oneProp') return `ceiling(qnorm(1 - ${inputs.alpha} / 2)^2 * ${inputs.p} * (1 - ${inputs.p}) / ${inputs.precision}^2)`;
  if (type === 'correlation') return `# install.packages("pwr")
pwr::pwr.r.test(r = ${inputs.r}, sig.level = ${inputs.alpha}, power = ${inputs.power}, alternative = ${alt})`;
  if (type === 'anova') return `# install.packages("pwr")
pwr::pwr.anova.test(k = ${inputs.groups}, f = ${inputs.f}, sig.level = ${inputs.alpha}, power = ${inputs.power})`;
  if (type === 'survival') return `# Schoenfeld events for log-rank/Cox
ceiling((qnorm(1 - ${inputs.alpha} / ${inputs.sided === 'one' ? 1 : 2}) + qnorm(${inputs.power}))^2 / (log(${inputs.hr})^2 * ${fmt(1 / (1 + inputs.allocation), 6)} * ${fmt(inputs.allocation / (1 + inputs.allocation), 6)}))`;
  return '';
}
function runSampleSize() {
  showError('ssError', '');
  try {
    const type = $('ssType').value;
    const alpha = Number($('ssAlpha').value), power = Number($('ssPower').value);
    const dropout = Number($('ssDropout').value) / 100;
    const sided = $('ssSided') ? $('ssSided').value : 'two';
    let res, formula, inputs;
    if (type === 'twoMeans') {
      const d = Number($('ssD').value), allocation = Number($('ssAlloc').value);
      res = S.sampleSizeTwoMeans({ d, alpha, power, allocation, dropout, sided });
      inputs = { d, alpha, power, allocation, dropout, sided };
      formula = 'حساب تكراري بمعادلة t لعينتين مستقلتين (كما في R: pwr.t.test)؛ d=فرق المتوسطين/SD المشترك.';
    } else if (type === 'pairedMeans') {
      const d = Number($('ssD').value);
      res = S.sampleSizePairedMeans({ d, alpha, power, dropout, sided });
      inputs = { d, alpha, power, dropout, sided };
      formula = 'حساب t مزدوج/عينة واحدة؛ dz=متوسط الفرق/SD الفروق (R: pwr.t.test type="paired").';
    } else if (type === 'twoProps') {
      const p1 = Number($('ssP1').value), p2 = Number($('ssP2').value), allocation = Number($('ssAlloc').value);
      res = S.sampleSizeTwoProportions({ p1, p2, alpha, power, allocation, dropout, sided });
      inputs = { p1, p2, alpha, power, allocation, dropout, sided };
      formula = 'تقريب طبيعي لمقارنة نسبتين بتباين مجمّع تحت فرض العدم.';
    } else if (type === 'oneProp') {
      const p = Number($('ssP').value), precision = Number($('ssPrec').value);
      res = S.sampleSizeOneProportion({ p, precision, alpha, dropout });
      inputs = { p, precision, alpha, dropout };
      formula = 'n = z² · p(1−p) / precision² لتقدير نسبة بهامش خطأ محدد.';
    } else if (type === 'correlation') {
      const r = Number($('ssR').value);
      res = S.sampleSizeCorrelation({ r, alpha, power, dropout, sided });
      inputs = { r, alpha, power, dropout, sided };
      formula = 'تحويل Fisher z لاختبار ارتباط Pearson.';
    } else if (type === 'anova') {
      const f = Number($('ssF').value), groups = Number($('ssGroups').value);
      res = S.sampleSizeANOVA({ f, groups, alpha, power, dropout });
      inputs = { f, groups, alpha, power, dropout };
      formula = 'قوة noncentral F لـ ANOVA أحادي الاتجاه بمجموعات متساوية (R: pwr.anova.test)؛ f=Cohen f.';
    } else {
      const hr = Number($('ssHR').value), eventProbability = Number($('ssEventProb').value);
      const allocation = Number($('ssAlloc').value);
      res = S.sampleSizeSurvival({ hr, eventProbability, alpha, power, allocation, dropout, sided });
      inputs = { hr, eventProbability, alpha, power, allocation, dropout, sided };
      formula = 'Schoenfeld: الأحداث=(zα+zpower)²/[ln(HR)²·p(1−p)]، ثم N=الأحداث/احتمال الحدث أثناء المتابعة. يفترض proportional hazards ورقابة غير معلوماتية.';
    }
    const rCode = sampleSizeRCode(type, inputs);
    state.sampleSize = { type, inputs, result: res, formula, rCode };
    audit('sample_size_calculated', { type, inputs });
    let summary;
    if (res.events !== undefined) {
      summary = `الأحداث المطلوبة <strong>${res.events}</strong>؛ العدد الكلي <strong>${res.total}</strong> (${res.n1} + ${res.n2})` +
        (dropout > 0 ? `، وبعد تعويض التسرب <strong>${res.totalAdjusted}</strong> (${res.n1Adjusted} + ${res.n2Adjusted})` : '');
    } else if (res.nPerGroup !== undefined) {
      summary = `<strong>${res.nPerGroup}</strong> لكل مجموعة × ${res.groups} مجموعات (الإجمالي ${res.total})` +
        (dropout > 0 ? `، وبعد تعويض التسرب <strong>${res.nPerGroupAdjusted}</strong> لكل مجموعة (الإجمالي ${res.totalAdjusted})` : '');
    } else if (res.n1 !== undefined) {
      summary = `<strong>${res.n1}</strong> في المجموعة الأولى و<strong>${res.n2}</strong> في الثانية (الإجمالي ${res.total})` +
        (dropout > 0 ? `، وبعد تعويض تسرب ${fmt(dropout * 100, 0)}%: <strong>${res.n1Adjusted}</strong> و<strong>${res.n2Adjusted}</strong> (الإجمالي ${res.totalAdjusted})` : '');
    } else {
      summary = `<strong>${res.total}</strong> مشارك${type === 'pairedMeans' ? ' (أزواج)' : ''}` +
        (dropout > 0 ? `، وبعد تعويض التسرب: <strong>${res.totalAdjusted}</strong>` : '');
    }
    $('ssBox').innerHTML = `<article class="result"><h4>حجم العينة المطلوب</h4>
      <p>${summary}.</p><p class="hint">${esc(formula)} الافتراضات: α=${alpha}${type !== 'oneProp' ? `، القدرة=${power}` : ''}${inputs.sided ? `، اختبار ${inputs.sided === 'one' ? 'أحادي' : 'ثنائي'} الجانب` : ''}، عينة عشوائية بسيطة دون design effect أو clustering.</p></article>`;
  } catch (err) { showError('ssError', err.message || String(err)); }
}


/* ---------- Sample data (deterministic, synthetic) ---------- */
function loadSampleData() {
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const gauss = (mu, sd) => mu + sd * (rand() + rand() + rand() - 1.5) * 2;
  const headers = ['id', 'group', 'age', 'sex', 'bmi', 'outcome', 'q1', 'q2', 'q3', 'q4'];
  const data = [];
  for (let i = 1; i <= 60; i++) {
    const treatment = i <= 30;
    const base = gauss(3.4, 0.7);
    data.push({
      id: i, group: treatment ? 'Treatment' : 'Control',
      age: Math.round(gauss(treatment ? 55 : 58, 9)),
      sex: i % 3 === 0 ? 'Male' : 'Female',
      bmi: i === 5 ? null : Math.round(gauss(29, 3.5) * 10) / 10,
      outcome: rand() < (treatment ? 0.72 : 0.45) ? 1 : 0,
      q1: Math.min(5, Math.max(1, Math.round(base + gauss(0, 0.5)))),
      q2: Math.min(5, Math.max(1, Math.round(base + gauss(0, 0.5)))),
      q3: Math.min(5, Math.max(1, Math.round(base + gauss(0, 0.5)))),
      q4: Math.min(5, Math.max(1, Math.round(base + gauss(0, 0.5)))),
    });
  }
  data.push({ ...data[0] }); // exact duplicate on purpose, to demonstrate cleaning
  state.fileName = 'statmed-sample-data.csv';
  state.sha256 = '';
  state.sheets = { Sample: { headers, rows: data } };
  state.sheetName = 'Sample';
  audit('sample_data_loaded', { rows: data.length });
  setupSheetSelector();
  loadSheet('Sample');
}

/* ---------- Exports ---------- */
function csvEscape(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCSV(headers, rowsArr) {
  return '\uFEFF' + [headers, ...rowsArr].map((r) => r.map(csvEscape).join(',')).join('\n');
}
function exportCleanedCSV() {
  audit('exported', { kind: 'cleaned-csv' });
  download('statmed-cleaned-data.csv',
    toCSV(state.headers, rows().map((r) => state.headers.map((h) => r[h]))), 'text/csv;charset=utf-8');
}
function exportResultsCSV() {
  audit('exported', { kind: 'results-csv' });
  const out = [];
  for (const a of state.analyses) for (const r of a.csvRows) out.push([a.title, ...r]);
  if (state.quest) out.push(['Questionnaire reliability', 'Cronbach alpha', state.quest.items.join('+'), '', state.quest.n, `alpha=${fmt(state.quest.alpha)}`, `k=${state.quest.k}`, '', '', '']);
  for (const c of state.charts || []) out.push(['Chart', c.type, c.variable, c.group || '', c.n, '', '', '', `palette=${c.palette}`, '']);
  if (state.sampleSize) out.push(['Sample size', state.sampleSize.type, JSON.stringify(state.sampleSize.inputs), '', state.sampleSize.result.totalAdjusted, JSON.stringify(state.sampleSize.result), '', '', state.sampleSize.formula, '']);
  download('statmed-results.csv',
    toCSV(['Analysis', 'Test', 'Variable', 'Group/Term', 'n', 'Statistic', 'df', 'p', 'Estimate (95% CI)', 'Effect size'], out),
    'text/csv;charset=utf-8');
}
function analysisPlan() {
  return {
    statmedVersion: VERSION,
    generatedAt: new Date().toISOString(),
    file: { name: state.fileName, sheet: state.sheetName, sha256: state.sha256 || null,
      rowsBeforeCleaning: state.rowsBefore, rowsAfterCleaning: rows().length, columns: state.headers },
    variableTypes: state.varTypes,
    cleaningOptions: state.cleanOptions,
    cleaningLog: state.cleanLog,
    table1Group: state.table1Group || null,
    analyses: state.analyses.map((a) => a.spec),
    charts: (state.charts || []).map(({ svg, ...spec }) => spec),
    questionnaire: state.quest ? { items: state.quest.items, reversed: state.quest.reversed, scaleMin: state.quest.min, scaleMax: state.quest.max } : null,
    sampleSize: state.sampleSize,
    study: collectStudy(),
    suggestedPlan: state.suggestedPlan,
    planApproved: state.planApproved,
    clinicalWarnings: state.clinicalWarnings,
    clinicalDisabled: state.clinicalDisabled,
    clinicalOverrides: state.clinicalOverrides,
    reporting: reportingSummary(),
    auditTrail: state.audit,
    determinism: 'No randomness is used in any analysis; identical input and choices give identical output.',
  };
}
function exportPlan() {
  audit('exported', { kind: 'analysis-plan' });
  download('statmed-analysis-plan.json', JSON.stringify(analysisPlan(), null, 2), 'application/json');
}
function exportAudit() {
  audit('exported', { kind: 'audit-log' });
  download('statmed-audit-log.json', JSON.stringify({
    statmedVersion: VERSION, exportedAt: new Date().toISOString(),
    note: 'Actions and choices only; no raw data values are recorded.',
    auditTrail: state.audit,
  }, null, 2), 'application/json');
}
function rScript() {
  const isExcel = /\.(xlsx|xls)$/i.test(state.fileName);
  const lines = [];
  lines.push('# ============================================================');
  lines.push('# سكربت R يعيد تحليل StatMed على الملف الأصلي');
  lines.push(`# الملف: ${state.fileName} — الشيت: ${state.sheetName}`);
  lines.push(`# StatMed v${VERSION} — ${new Date().toISOString().slice(0, 10)}`);
  if (state.sha256) lines.push(`# SHA-256 للملف الأصلي: ${state.sha256}`);
  lines.push('# شغّلي السطور بالترتيب. غيّري مسار الملف عند الحاجة.');
  lines.push('# ============================================================');
  lines.push('');
  lines.push('# 1) المكتبات (ثبّتيها مرة واحدة إن لزم)');
  lines.push('# install.packages(c("readr", "readxl", "dplyr", "psych", "survival"))');
  lines.push('library(dplyr)');
  lines.push('');
  lines.push('# 2) قراءة الملف الأصلي');
  if (isExcel) {
    lines.push('library(readxl)');
    lines.push(`data <- read_excel("${state.fileName}", sheet = "${state.sheetName}")`);
  } else {
    lines.push('library(readr)');
    lines.push(`data <- read_csv("${state.fileName}", show_col_types = FALSE)`);
  }
  lines.push('data <- as.data.frame(data)');
  lines.push('');
  lines.push('# 3) خطوات التنظيف كما اختيرت في StatMed');
  lines.push('# إزالة الصفوف الفارغة تمامًا وتوحيد مسافات النصوص');
  lines.push('data <- data[rowSums(!is.na(data) & data != "") > 0, , drop = FALSE]');
  lines.push('data[] <- lapply(data, function(x) if (is.character(x)) trimws(x) else x)');
  if (state.cleanOptions.extractUnits) {
    lines.push('# استخراج الرقم من قيم رقم+وحدة في الأعمدة الرقمية فقط (اختيار المستخدم)');
    lines.push('# النمط يقبل رقمًا واحدًا متبوعًا بوحدة، ويرفض النطاقات والتواريخ والأكواد');
    for (const h of colsOfType(['numeric', 'ordinal'])) {
      lines.push(`if (is.character(data$${rName(h)})) data$${rName(h)} <- ifelse(grepl("^\\s*-?[0-9][0-9,]*(\\.[0-9]+)?\\s*[A-Za-zµ°%/]+\\s*$", data$${rName(h)}), as.numeric(gsub(",", "", sub("^\\s*(-?[0-9][0-9,]*(\\.[0-9]+)?).*$", "\\1", data$${rName(h)}))), suppressWarnings(as.numeric(data$${rName(h)})))`);
    }
  }
  if (state.clinicalWarnings.length) {
    lines.push('# تنبيهات معقولية إكلينيكية ظهرت في StatMed (تحذير فقط، دون تعديل البيانات):');
    for (const w of state.clinicalWarnings)
      lines.push(`# ${w.column}: ${w.outOfRangeCount} قيمة خارج ${w.min}-${w.max} ${w.unit || ''}`);
  }
  if (state.cleanOptions.duplicates === 'remove') {
    lines.push('# حذف الصفوف المكررة تمامًا (اختيار المستخدم)');
    lines.push('data <- data[!duplicated(data), , drop = FALSE]');
  } else lines.push('# الصفوف المكررة أُبقيت باختيار المستخدم');
  const miss = state.cleanOptions.missing;
  if (miss === 'drop') {
    lines.push('# حذف الصفوف ذات القيم المفقودة في الأعمدة القابلة للتحليل');
    lines.push(`data <- data[complete.cases(data[, c(${analysable().map((h) => '"' + h + '"').join(', ')})]), , drop = FALSE]`);
  } else if (miss === 'median' || miss === 'mean') {
    lines.push(`# تعويض القيم المفقودة (${miss === 'median' ? 'وسيط/منوال' : 'متوسط/منوال'})`);
    for (const h of analysable()) {
      if (['numeric', 'ordinal'].includes(state.varTypes[h]))
        lines.push(`data$${rName(h)}[is.na(data$${rName(h)})] <- ${miss}(data$${rName(h)}, na.rm = TRUE)`);
      else
        lines.push(`{ m <- names(sort(table(data$${rName(h)}), decreasing = TRUE))[1]; data$${rName(h)}[is.na(data$${rName(h)})] <- m }`);
    }
  } else lines.push('# القيم المفقودة تُركت كما هي؛ كل تحليل يستخدم الحالات المكتملة لمتغيراته');
  lines.push('');
  lines.push('# 4) تعريف المتغيرات (identifier مستبعد من التحليل)');
  for (const h of state.headers) lines.push(`# ${h}: ${state.varTypes[h]}`);
  lines.push('');
  lines.push('# 5) الوصف');
  for (const h of colsOfType(['numeric', 'ordinal']))
    lines.push(`summary(data$${rName(h)}); sd(data$${rName(h)}, na.rm = TRUE)  # SD للعينة (n-1)`);
  for (const h of colsOfType(['categorical', 'binary']))
    lines.push(`table(data$${rName(h)}, useNA = "ifany"); prop.table(table(data$${rName(h)})) * 100`);
  lines.push('');
  lines.push('# 6) التحليلات المنفذة');
  if (!state.analyses.length && !state.quest) lines.push('# لم تُنفذ تحليلات بعد');
  state.analyses.forEach((a, i) => { lines.push(`# --- ${i + 1}. ${a.title} ---`); lines.push(a.rCode); lines.push(''); });
  if (state.quest) { lines.push('# --- ثبات الاستبيان ---'); lines.push(state.quest.rCode); lines.push(''); }
  (state.charts || []).forEach((c, i) => {
    lines.push(`# --- رسم ${i + 1}: ${c.type} (${c.palette}) ---`);
    lines.push(c.rCode || '# رسم وصفي في StatMed');
    lines.push('');
  });
  if (state.sampleSize) {
    lines.push('# --- حجم العينة (للتوثيق) ---');
    lines.push(`# ${JSON.stringify(state.sampleSize.inputs)} -> ${JSON.stringify(state.sampleSize.result)}`);
    lines.push(`# ${state.sampleSize.formula}`);
    if (state.sampleSize.rCode) lines.push(state.sampleSize.rCode);
  }
  lines.push('');
  lines.push('# ملحوظة: راجعي النتائج مقابل بروتوكول الدراسة قبل النشر.');
  return lines.join('\n');
}
/* ---------- Private re-analysis code package (R + SPSS) ----------
   Generated locally from the current session only. These scripts are NOT
   embedded in the shareable Word report or results CSV. A static app has
   no accounts/server, so the feature button itself cannot be hidden from
   anyone who opens the app link; another person's session code/data are
   never uploaded or shown, and only the person who downloads on their own
   device receives their own session scripts. No password gate is added,
   because client-side password checks would not provide real security. */
const spssQuote = (v) => "'" + String(v == null ? '' : v).replace(/'/g, "''") + "'";
const spssComment = (v) => '* ' + String(v == null ? '' : v).replace(/\s*\n\s*/g, ' ').replace(/\.$/, '') + '.';
function spssNameMap() {
  const reserved = new Set(['ALL','AND','BY','EQ','GE','GT','LE','LT','NE','NOT','OR','TO','WITH',
    'DATA','FILE','VARIABLES','VALUE','LABELS','COMPUTE','EXECUTE','SELECT','IF','DO','END']);
  const map = {}, used = new Set();
  for (const h of analysable()) {
    let base = String(h).normalize('NFKD').replace(/[^\w]/g, '_').replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'variable';
    if (/^\d/.test(base)) base = 'v_' + base;
    base = base.slice(0, 58);
    let name = base, i = 2;
    while (used.has(name.toLowerCase()) || reserved.has(name.toUpperCase())) name = `${base}_${i++}`;
    used.add(name.toLowerCase());
    map[h] = name;
  }
  return map;
}
function spssIsNumericColumn(col) {
  const vals = colValues(col).filter((v) => !isMissing(v));
  return vals.length > 0 && vals.every((v) => toNum(v) !== null);
}
function spssValue(v) {
  return (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && toNum(v) !== null))
    ? String(toNum(v)) : spssQuote(v);
}
function spssScript() {
  const names = spssNameMap();
  const V = (col) => names[col] || String(col).replace(/[^\w]/g, '_');
  const isExcel = /\.(xlsx|xls)$/i.test(state.fileName);
  const lines = [];
  const add = (...xs) => xs.forEach((x) => lines.push(x));
  const created = new Set();
  const helperFor = (col) => 'smc_' + V(col);
  const ensureHelper = (col) => {
    const helper = helperFor(col);
    if (!created.has(helper)) {
      created.add(helper);
      const levels = distinctValues(col);
      add(spssComment(`ترميز رقمي مؤقت لمتغير ${col} لاستخدامه في أوامر SPSS التي تحتاج مجموعات رقمية`));
      add(`COMPUTE ${helper} = $SYSMIS.`);
      levels.forEach((lv, i) => add(`IF (${V(col)} = ${spssValue(lv)}) ${helper} = ${i + 1}.`));
      add(`VARIABLE LABELS ${helper} ${spssQuote(col + ' (numeric code)')}.`);
      if (levels.length) add(`VALUE LABELS ${helper} ${levels.map((lv, i) => `${i + 1} ${spssQuote(lv)}`).join(' ')}.`);
      add('EXECUTE.', '');
    }
    return helper;
  };
  const eventHelper = (col, eventValue) => {
    const helper = ('sme_' + V(col) + '_' + String(eventValue).replace(/[^\w]/g, '_')).slice(0, 62);
    if (!created.has(helper)) {
      created.add(helper);
      add(spssComment(`مؤشر حدث: 1 عندما ${col} = ${eventValue}، و0 لغيره غير المفقود`));
      add(`COMPUTE ${helper} = $SYSMIS.`);
      add(`IF (NOT MISSING(${V(col)})) ${helper} = (${V(col)} = ${spssValue(eventValue)}).`);
      add(`VARIABLE LABELS ${helper} ${spssQuote(col + ' = ' + eventValue + ' (event indicator)')}.`);
      add(`VALUE LABELS ${helper} 0 'No / censored' 1 'Yes / event'.`, 'EXECUTE.', '');
    }
    return helper;
  };
  const predictorTerms = (predictors) => {
    const terms = [];
    for (const col of predictors) {
      const type = state.varTypes[col];
      if (['numeric', 'ordinal'].includes(type) || (type === 'binary' && spssIsNumericColumn(col))) {
        terms.push(V(col));
      } else {
        const levels = distinctValues(col);
        add(spssComment(`متغيرات صورية dummy لـ ${col}؛ الفئة المرجعية: ${levels[0]}`));
        levels.slice(1).forEach((lv, i) => {
          const dummy = (`smd_${V(col)}_${i + 1}`).slice(0, 62);
          if (!created.has(dummy)) {
            created.add(dummy);
            add(`COMPUTE ${dummy} = $SYSMIS.`);
            add(`IF (NOT MISSING(${V(col)})) ${dummy} = (${V(col)} = ${spssValue(lv)}).`);
            add(`VARIABLE LABELS ${dummy} ${spssQuote(`${col} = ${lv} (ref: ${levels[0]})`)}.`);
          }
          terms.push(dummy);
        });
        add('EXECUTE.');
      }
    }
    return terms;
  };

  add('* ============================================================.',
      '* StatMed private SPSS syntax — إعادة تحليل الجلسة الحالية.',
      spssComment(`الملف: ${state.fileName} — الشيت: ${state.sheetName}`),
      `* StatMed v${VERSION} — ${new Date().toISOString().slice(0, 10)}.`);
  if (state.sha256) add(`* SHA-256 للملف الأصلي: ${state.sha256}.`);
  add('* هذا الملف يُولد محليًا من جلسة المستخدم ولا يُرفع إلى خادم.',
      '* لم يُشغّل هذا syntax داخل SPSS أثناء بناء StatMed؛ راجع أسماء المتغيرات والمسار قبل التشغيل.',
      '* ============================================================.', '',
      '* 1) قراءة الملف الأصلي. عدّل المسار الكامل عند الحاجة.');
  if (isExcel) {
    add('GET DATA',
        '  /TYPE=XLSX',
        `  /FILE=${spssQuote(state.fileName)}`,
        `  /SHEET=name ${spssQuote(state.sheetName)}`,
        '  /CELLRANGE=FULL',
        '  /READNAMES=ON',
        '  /DATATYPEMIN PERCENTAGE=95.0',
        '  /HIDDEN IGNORE=YES.',
        'EXECUTE.',
        spssComment('إذا غيّر SPSS اسم عمود أصلي ليتوافق مع قواعده، أعد تسميته يدويًا إلى الاسم المستخدم أدناه قبل المتابعة'));
  } else {
    const formats = state.headers.map((h, i) => {
      if (!names[h]) return `sm_excluded_${i + 1} A128`;
      const numeric = ['numeric', 'ordinal'].includes(state.varTypes[h]) ||
        (['binary', 'categorical'].includes(state.varTypes[h]) && spssIsNumericColumn(h));
      return `${names[h]} ${numeric ? 'F12.4' : 'A128'}`;
    });
    add(spssComment('يفترض الأمر فاصلة , كفاصل؛ غيّر DELIMITERS إذا كان ملفك يستخدم فاصلة منقوطة أو Tab'),
        'GET DATA',
        '  /TYPE=TXT',
        `  /FILE=${spssQuote(state.fileName)}`,
        "  /ENCODING='UTF8'",
        '  /DELCASE=LINE',
        '  /DELIMITERS=","',
        '  /QUALIFIER=\'"\'',
        '  /ARRANGEMENT=DELIMITED',
        '  /FIRSTCASE=2',
        '  /IMPORTCASE=ALL',
        `  /VARIABLES=${formats.join(' ')}.`,
        'EXECUTE.');
  }
  add('', '* 2) تعريف المتغيرات. أعمدة identifier/ignore مستبعدة من كل التحليلات التالية.');
  for (const h of analysable()) {
    add(`VARIABLE LABELS ${V(h)} ${spssQuote(h + ' (' + state.varTypes[h] + ')')}.`);
    const level = ['numeric'].includes(state.varTypes[h]) ? 'SCALE'
      : state.varTypes[h] === 'ordinal' ? 'ORDINAL' : 'NOMINAL';
    add(`VARIABLE LEVEL ${V(h)} (${level}).`);
    if (['categorical', 'binary'].includes(state.varTypes[h])) {
      const levels = distinctValues(h);
      if (levels.length && levels.length <= 50)
        add(`VALUE LABELS ${V(h)} ${levels.map((lv) => `${spssValue(lv)} ${spssQuote(lv)}`).join(' ')}.`);
    }
  }
  add('', '* 3) خطوات التنظيف كما اختيرت في StatMed.');
  const stringCols = analysable().filter((h) => !spssIsNumericColumn(h));
  if (stringCols.length) {
    add(spssComment('توحيد مسافات النصوص في المتغيرات النصية القابلة للتحليل'));
    stringCols.forEach((h) => add(`COMPUTE ${V(h)} = LTRIM(RTRIM(${V(h)})).`));
    add('EXECUTE.');
  }
  if (state.cleanOptions.extractUnits) {
    add(spssComment('استخراج الوحدات كان مفعّلًا في StatMed. لا يوجد مقابل SPSS مباشر آمن لكل صيغ رقم+وحدة؛ راجع القيم النصية يدويًا أو استخدم البيانات المنظفة المصدّرة، ولا تحوّل التواريخ أو النطاقات أو الأكواد الغامضة'));
  }
  const numericCols = analysable().filter((h) => ['numeric', 'ordinal'].includes(state.varTypes[h]));
  if (numericCols.length) {
    add(spssComment('تحويل الأعمدة الرقمية المكتوبة كنص إلى أرقام عند الإمكان؛ راجع تحذيرات SPSS للقيم غير الرقمية'));
    numericCols.forEach((h) => add(`ALTER TYPE ${V(h)} (F12.4).`));
    add('EXECUTE.');
  }
  if (state.clinicalWarnings.length) {
    add(spssComment('تنبيهات معقولية إكلينيكية ظهرت في StatMed (تحذير فقط، دون تعديل البيانات)'));
    state.clinicalWarnings.forEach((w) =>
      add(spssComment(`${w.column}: ${w.outOfRangeCount} قيمة خارج ${w.min}-${w.max} ${w.unit || ''}`)));
  }
  if (analysable().length) {
    const numericAnalysable = analysable().filter((h) => spssIsNumericColumn(h));
    const stringAnalysable = analysable().filter((h) => !spssIsNumericColumn(h));
    const emptyParts = [];
    if (numericAnalysable.length) emptyParts.push(`NMISS(${numericAnalysable.map(V).join(', ')}) = ${numericAnalysable.length}`);
    stringAnalysable.forEach((h) => emptyParts.push(`${V(h)} = ''`));
    if (emptyParts.length) {
      add(spssComment('حذف الصفوف الفارغة تمامًا في الأعمدة القابلة للتحليل'),
          `SELECT IF NOT (${emptyParts.join(' AND ')}).`, 'EXECUTE.');
    }
  }
  if (state.cleanOptions.duplicates === 'remove' && analysable().length) {
    add(spssComment('حذف الصفوف المكررة في الأعمدة القابلة للتحليل. ملحوظة: StatMed يقارن كل أعمدة الملف، بينما هذا الأمر يستبعد identifier عمدًا؛ راجع الصفوف التي تختلف في المعرّف فقط'),
        `SORT CASES BY ${analysable().map(V).join(' ')}.`,
        `MATCH FILES /FILE=* /BY ${analysable().map(V).join(' ')} /FIRST=sm_primary /LAST=sm_last.`,
        'SELECT IF sm_primary = 1.', 'EXECUTE.');
  } else add(spssComment('الصفوف المكررة أُبقيت باختيار المستخدم'));
  const miss = state.cleanOptions.missing;
  if (miss === 'drop' && analysable().length) {
    const numericAnalysable = analysable().filter((h) => spssIsNumericColumn(h));
    const stringAnalysable = analysable().filter((h) => !spssIsNumericColumn(h));
    const parts = [];
    if (numericAnalysable.length) parts.push(`NMISS(${numericAnalysable.map(V).join(', ')}) = 0`);
    stringAnalysable.forEach((h) => parts.push(`${V(h)} <> ''`));
    add(spssComment('حذف الصفوف ذات القيم المفقودة في الأعمدة القابلة للتحليل'),
        `SELECT IF (${parts.join(' AND ')}).`, 'EXECUTE.');
  } else if (miss === 'median' || miss === 'mean') {
    add(spssComment(`تعويض القيم المفقودة الرقمية بـ ${miss === 'median' ? 'الوسيط' : 'المتوسط'} كما في StatMed`));
    numericCols.forEach((h) =>
      add(`RMV /${V(h)}=${miss === 'median' ? 'MEDIAN' : 'SMEAN'}(${V(h)}).`));
    if (analysable().some((h) => !['numeric', 'ordinal'].includes(state.varTypes[h])))
      add(spssComment('تعويض الفئات بالمنوال في StatMed يحتاج خطوة يدوية في SPSS بعد فحص التكرارات؛ لم تُدمج قيمة منوال من البيانات في هذا الملف'));
    add('EXECUTE.');
  } else add(spssComment('القيم المفقودة تُركت كما هي؛ كل تحليل يستخدم الحالات المكتملة لمتغيراته'));

  add('', '* 4) الوصف وTable 1.');
  if (numericCols.length) {
    add(`DESCRIPTIVES VARIABLES=${numericCols.map(V).join(' ')}`,
        '  /STATISTICS=MEAN STDDEV MIN MAX.',
        `EXAMINE VARIABLES=${numericCols.map(V).join(' ')}`,
        '  /PLOT=NONE /STATISTICS=DESCRIPTIVES /MISSING=LISTWISE /NOTOTAL.');
  }
  const catCols = colsOfType(['categorical', 'binary']);
  if (catCols.length) add(`FREQUENCIES VARIABLES=${catCols.map(V).join(' ')} /ORDER=ANALYSIS.`);
  if (state.table1Group && names[state.table1Group]) {
    const g = state.table1Group;
    add(spssComment(`Table 1 حسب ${g}`));
    const tableNumeric = numericCols.filter((h) => h !== g);
    if (tableNumeric.length)
      add(`MEANS TABLES=${tableNumeric.map(V).join(' ')} BY ${V(g)}`,
          '  /CELLS=MEAN STDDEV MEDIAN COUNT.');
    catCols.filter((h) => h !== g).forEach((h) =>
      add(`CROSSTABS /TABLES=${V(h)} BY ${V(g)} /CELLS=COUNT COLUMN.`));
  }

  add('', '* 5) التحليلات المنفذة في الجلسة.');
  if (!state.analyses.length && !state.quest) add(spssComment('لم تُنفذ تحليلات بعد'));
  state.analyses.forEach((a, i) => {
    add('', spssComment(`${i + 1}. ${a.title}`));
    const sp = a.spec || {};
    try {
      if (sp.type === 'compareNumeric') {
        const g = ensureHelper(sp.group), levels = distinctValues(sp.group);
        add(`T-TEST GROUPS=${g}(1 ${levels.length}) /VARIABLES=${V(sp.outcome)} /CRITERIA=CI(.95).`,
            `NPAR TESTS /M-W=${V(sp.outcome)} BY ${g}(1 ${levels.length}) /MISSING ANALYSIS.`,
            spssComment('SPSS يعرض Mann-Whitney بالتقريب الطبيعي عادة؛ راجع طريقة exact/approximate التي صرّح بها StatMed في النتيجة'));
      } else if (sp.type === 'compareCategorical') {
        add(`CROSSTABS /TABLES=${V(sp.group)} BY ${V(sp.outcome)}`,
            '  /STATISTICS=CHISQ PHI RISK',
            '  /CELLS=COUNT ROW COLUMN.',
            spssComment('Fisher-Freeman-Halton للجداول R x C يحتاج Exact Tests (أو Monte Carlo) عند توفرها في إصدار/ترخيص SPSS؛ المقارنات الزوجية post-hoc مع Holm/Bonferroni لا مقابل مباشر لها في CROSSTABS الأساسية: أعدها في R أو يدويًا من قيم p الخام'));
      } else if (sp.type === 'multiGroup') {
        const g = ensureHelper(sp.group), levels = distinctValues(sp.group);
        add(`ONEWAY ${V(sp.outcome)} BY ${g}`,
            '  /STATISTICS DESCRIPTIVES HOMOGENEITY',
            '  /POSTHOC=TUKEY ALPHA(0.05).',
            `NPAR TESTS /K-W=${V(sp.outcome)} BY ${g}(1 ${levels.length}) /MISSING ANALYSIS.`,
            spssComment('Dunn-Holm post-hoc لا يوجد له مقابل مباشر في أوامر SPSS الأساسية؛ أعد حسابه في R أو يدويًا مع تصحيح Holm'));
      } else if (sp.type === 'correlation') {
        add(`CORRELATIONS /VARIABLES=${V(sp.x)} ${V(sp.y)} /PRINT=TWOTAIL SIG /MISSING=PAIRWISE.`,
            `NONPAR CORR /VARIABLES=${V(sp.x)} ${V(sp.y)} /PRINT=SPEARMAN TWOTAIL /MISSING=PAIRWISE.`);
      } else if (sp.type === 'paired') {
        add(`T-TEST PAIRS=${V(sp.after)} WITH ${V(sp.before)} (PAIRED) /CRITERIA=CI(.95).`,
            `NPAR TESTS /WILCOXON=${V(sp.after)} WITH ${V(sp.before)} (PAIRED) /MISSING ANALYSIS.`,
            spssComment('راجع تصريح StatMed عن exact مقابل التقريب الطبيعي في Wilcoxon'));
      } else if (sp.type === 'survival') {
        const ev = eventHelper(sp.event, sp.eventValue);
        if (sp.group) {
          const g = ensureHelper(sp.group);
          add(`KM ${V(sp.time)} BY ${g} /STATUS=${ev}(1) /PRINT TABLE /PLOT SURVIVAL /TEST LOGRANK.`);
        } else add(`KM ${V(sp.time)} /STATUS=${ev}(1) /PRINT TABLE /PLOT SURVIVAL.`);
      } else if (sp.type === 'logistic') {
        const ev = eventHelper(sp.outcome, sp.eventLevel);
        const terms = predictorTerms(sp.predictors || []);
        add(spssComment(`الحدث: ${sp.outcome} = ${sp.eventLevel}. ترميز الفئات المرجعية بالمتغيرات الصورية أدناه`),
            `LOGISTIC REGRESSION VARIABLES ${ev}`,
            `  /METHOD=ENTER ${terms.join(' ')}`,
            '  /PRINT=CI(95) GOODFIT',
            '  /CRITERIA=PIN(.05) POUT(.10) ITERATE(20) CUT(.5).',
            spssComment('إذا ظهر تحذير separation أو عدم تقارب أو EPV<10 في StatMed فلا تنشر النموذج كما هو؛ راجعه مع إحصائي'));
      } else if (sp.type === 'linear') {
        const terms = predictorTerms(sp.predictors || []);
        add('REGRESSION /MISSING LISTWISE',
            `  /DEPENDENT ${V(sp.outcome)}`,
            `  /METHOD=ENTER ${terms.join(' ')}`,
            '  /STATISTICS COEFF OUTS CI(95) R ANOVA.');
      } else if (sp.type === 'oneSample') {
        add(`T-TEST /TESTVAL=${sp.mu} /VARIABLES=${V(sp.outcome)} /CRITERIA=CI(.95).`);
        if (!created.has('sm_reference_value')) {
          created.add('sm_reference_value');
          add(`COMPUTE sm_reference_value = ${sp.mu}.`, 'EXECUTE.');
        }
        add(`NPAR TESTS /WILCOXON=${V(sp.outcome)} WITH sm_reference_value (PAIRED) /MISSING ANALYSIS.`,
            spssComment('راجع تصريح StatMed عن exact مقابل التقريب الطبيعي في Wilcoxon'));
      } else if (sp.type === 'oneProportion') {
        const ev = eventHelper(sp.outcome, sp.eventValue);
        add(`FREQUENCIES VARIABLES=${ev} /ORDER=ANALYSIS.`,
            `NPAR TESTS /BINOMIAL(${sp.p0})=${ev}(1) /MISSING ANALYSIS.`);
      } else if (sp.type === 'mcnemar') {
        add(`CROSSTABS /TABLES=${V(sp.before)} BY ${V(sp.after)} /STATISTICS=MCNEMAR /CELLS=COUNT.`,
            spssComment('McNemar exact في StatMed يقابل اختبار binomial على الأزواج المختلفة؛ تحقق من Exact Tests في SPSS عند الحاجة'));
      } else if (sp.type === 'repeated' && sp.kind === 'binary') {
        const evs = (sp.measures || []).map((c) => eventHelper(c, sp.eventValue || '1'));
        add(`NPAR TESTS /COCHRAN=${evs.join(' ')} /MISSING ANALYSIS.`);
      } else if (sp.type === 'repeated') {
        const measures = sp.measures || [];
        add('GLM ' + measures.map(V).join(' '),
            `  /WSFACTOR=time ${measures.length} Polynomial`,
            '  /MEASURE=outcome',
            '  /PRINT=DESCRIPTIVE ETASQ',
            '  /WSDESIGN=time.',
            `NPAR TESTS /FRIEDMAN=${measures.map(V).join(' ')} /MISSING ANALYSIS.`);
        for (let x = 0; x < measures.length; x++) for (let y = x + 1; y < measures.length; y++)
          add(`NPAR TESTS /WILCOXON=${V(measures[y])} WITH ${V(measures[x])} (PAIRED) /MISSING ANALYSIS.`);
        add(spssComment('طبّق تصحيح Holm يدويًا على قيم p الزوجية بعد Friedman كما فعل StatMed'));
      } else if (sp.type === 'twoWay') {
        const ga = ensureHelper(sp.factorA), gb = ensureHelper(sp.factorB);
        add(`UNIANOVA ${V(sp.outcome)} BY ${ga} ${gb}`,
            '  /METHOD=SSTYPE(2)',
            '  /PRINT=DESCRIPTIVE ETASQ',
            `  /DESIGN=${ga} ${gb} ${ga}*${gb}.`);
      } else if (sp.type === 'ancova') {
        const g = ensureHelper(sp.group);
        add(`UNIANOVA ${V(sp.outcome)} BY ${g} WITH ${V(sp.covariate)}`,
            '  /METHOD=SSTYPE(3)',
            '  /PRINT=DESCRIPTIVE ETASQ PARAMETER',
            `  /EMMEANS=TABLES(${g}) WITH(${V(sp.covariate)}=MEAN) COMPARE ADJ(BONFERRONI)`,
            `  /DESIGN=${g} ${V(sp.covariate)}.`,
            spssComment('فحص تجانس الميول'),
            `UNIANOVA ${V(sp.outcome)} BY ${g} WITH ${V(sp.covariate)}`,
            `  /DESIGN=${g} ${V(sp.covariate)} ${g}*${V(sp.covariate)}.`);
      } else if (sp.type === 'roc') {
        const ev = eventHelper(sp.outcome, sp.eventValue);
        add(`ROC ${V(sp.score)} BY ${ev} (1)`,
            '  /PLOT=CURVE(REFERENCE)',
            '  /PRINT=SE COORDINATES',
            '  /CRITERIA=CUTOFF(INCLUDE) TESTPOS(LARGE) DISTRIBUTION(FREE) CI(95).',
            spssComment(sp.cutoff === null || sp.cutoff === undefined
              ? 'لم يختر المستخدم cut-off؛ Youden في StatMed اقتراح فقط ويحتاج تحققًا سريريًا/خارجيًا'
              : `عند cut-off المختار ${sp.cutoff} اقرأ sensitivity/specificity من جدول Coordinates؛ PPV/NPV تعتمد على الانتشار وتحتاج حسابًا يدويًا من جدول 2x2`));
      } else if (sp.type === 'agreement' && sp.kind === 'kappa') {
        add(`CROSSTABS /TABLES=${V(sp.a)} BY ${V(sp.b)} /STATISTICS=KAPPA /CELLS=COUNT.`,
            spssComment('فترة ثقة kappa في StatMed بصيغة Fleiss-Cohen-Everitt؛ قد تختلف طريقة عرض SE/CI في SPSS'));
      } else if (sp.type === 'agreement' && sp.kind === 'icc') {
        add(`RELIABILITY /VARIABLES=${(sp.raters || []).map(V).join(' ')}`,
            "  /SCALE('ICC') ALL /MODEL=ALPHA",
            '  /ICC=MODEL(TWOWAY) TYPE(ABSOLUTE) CIN=95 TESTVAL=0.');
      } else if (sp.type === 'agreement' && sp.kind === 'bland') {
        add(`COMPUTE sm_ba_diff = ${V(sp.b)} - ${V(sp.a)}.`,
            `COMPUTE sm_ba_mean = (${V(sp.b)} + ${V(sp.a)}) / 2.`,
            'EXECUTE.',
            'DESCRIPTIVES VARIABLES=sm_ba_diff /STATISTICS=MEAN STDDEV.',
            'GRAPH /SCATTERPLOT(BIVAR)=sm_ba_mean WITH sm_ba_diff /MISSING=LISTWISE.',
            spssComment('حدود الاتفاق = bias ± 1.96×SD للفروق؛ احسبها من مخرجات DESCRIPTIVES وراجع proportional bias بارتباط الفرق بالمتوسط'),
            'CORRELATIONS /VARIABLES=sm_ba_mean sm_ba_diff /PRINT=TWOTAIL SIG /MISSING=PAIRWISE.');
      } else if (sp.type === 'cox') {
        const ev = eventHelper(sp.event, sp.eventValue);
        const terms = predictorTerms(sp.predictors || []);
        add(`COXREG ${V(sp.time)} /STATUS=${ev}(1)`,
            `  /METHOD=ENTER ${terms.join(' ')}`,
            '  /PRINT=CI(95)',
            '  /CRITERIA=PIN(.05) POUT(.10) ITERATE(20).',
            spssComment('StatMed يستخدم Efron ties؛ تحقق من طريقة معالجة ties في إصدار SPSS لديك قبل مقارنة HR حرفيًا'),
            spssComment('إذا ظهر تحذير separation أو عدم تقارب أو EPV<10 في StatMed فلا تنشر النموذج كما هو؛ راجعه مع إحصائي'));
      } else {
        add(spssComment('لا يوجد مقابل SPSS مباشر موثق لهذا التحليل في StatMed؛ استخدم سكربت R الخاص أو خطوات يدوية موثقة'));
      }
    } catch (err) {
      add(spssComment('تعذر توليد مقابل SPSS لهذا التحليل تلقائيًا؛ استخدم سكربت R الخاص وراجع المواصفات في analysis-plan.json'));
    }
  });

  if (state.quest) {
    const q = state.quest;
    add('', spssComment('الاستبيان: عكس البنود، الدرجات، الثبات، حدود القطع والمقارنات'));
    const itemVar = {};
    for (const item of q.items) {
      if ((q.reversed || []).includes(item)) {
        const rv = (V(item) + '_r').slice(0, 62);
        itemVar[item] = rv;
        add(`COMPUTE ${rv} = ${q.min} + ${q.max} - ${V(item)}.`,
            `VARIABLE LABELS ${rv} ${spssQuote(item + ' (reverse scored)')}.`);
      } else itemVar[item] = V(item);
    }
    add('EXECUTE.');
    const scoreCommand = (target, items) => {
      const vars = items.map((item) => itemVar[item]);
      if (q.missingPolicy === 'prorate') {
        const minAnswered = Math.ceil((q.minProportion || 1) * items.length);
        add(`COMPUTE ${target} = MEAN.${minAnswered}(${vars.join(', ')}) * ${items.length}.`,
            spssComment(`Prorating عند إجابة ${Math.round((q.minProportion || 1) * 100)}% على الأقل من البنود`));
      } else {
        add(`COMPUTE ${target} = SUM.${items.length}(${vars.join(', ')}).`,
            spssComment('حالات مكتملة فقط: الدرجة مفقودة إذا غاب أي بند'));
      }
    };
    scoreCommand('smq_total', q.items);
    add("VARIABLE LABELS smq_total 'Questionnaire total score'.",
        `RELIABILITY /VARIABLES=${q.items.map((item) => itemVar[item]).join(' ')}`,
        "  /SCALE('Questionnaire total') ALL /MODEL=ALPHA",
        '  /STATISTICS=DESCRIPTIVE SCALE CORR /SUMMARY=TOTAL.',
        'DESCRIPTIVES VARIABLES=smq_total /STATISTICS=MEAN STDDEV MIN MAX.',
        'EXAMINE VARIABLES=smq_total /PLOT=NONE /STATISTICS=DESCRIPTIVES /MISSING=LISTWISE /NOTOTAL.');
    const domainVars = [];
    (q.domains || []).forEach((d, i) => {
      const dv = `smq_domain_${i + 1}`;
      domainVars.push(dv);
      scoreCommand(dv, d.items);
      add(`VARIABLE LABELS ${dv} ${spssQuote(d.name + ' score')}.`,
          `RELIABILITY /VARIABLES=${d.items.map((item) => itemVar[item]).join(' ')}`,
          `  /SCALE(${spssQuote(d.name)}) ALL /MODEL=ALPHA`,
          '  /STATISTICS=DESCRIPTIVE SCALE CORR /SUMMARY=TOTAL.');
    });
    add('EXECUTE.');
    (q.cutoffs || []).forEach((c, i) => {
      add(`COMPUTE smq_above_cutoff_${i + 1} = (smq_total >= ${c}).`,
          `VARIABLE LABELS smq_above_cutoff_${i + 1} ${spssQuote('Total score >= ' + c)}.`,
          `FREQUENCIES VARIABLES=smq_above_cutoff_${i + 1} /ORDER=ANALYSIS.`);
    });
    if (q.group && names[q.group]) {
      const g = ensureHelper(q.group), levels = distinctValues(q.group);
      if (levels.length === 2) {
        add(`T-TEST GROUPS=${g}(1 2) /VARIABLES=smq_total /CRITERIA=CI(.95).`,
            `NPAR TESTS /M-W=smq_total BY ${g}(1 2) /MISSING ANALYSIS.`);
      } else add(spssComment('مقارنة درجات الاستبيان في StatMed لمجموعتين فقط؛ راجع عدد مستويات متغير المجموعة يدويًا'));
    }
    if (domainVars.length >= 2) {
      add(`CORRELATIONS /VARIABLES=${domainVars.join(' ')} /PRINT=TWOTAIL SIG /MISSING=PAIRWISE.`,
          `NONPAR CORR /VARIABLES=${domainVars.join(' ')} /PRINT=SPEARMAN TWOTAIL /MISSING=PAIRWISE.`);
    }
  }

  (state.charts || []).forEach((c, i) => {
    add('', spssComment(`رسم ${i + 1}: ${c.type} — ${c.variable}${c.group ? ' حسب ' + c.group : ''} (${c.palette})`));
    if (!names[c.variable]) { add(spssComment('متغير الرسم غير قابل للتحليل؛ لا أمر SPSS')); return; }
    if (c.type === 'histogram') add(`GRAPH /HISTOGRAM(NORMAL)=${V(c.variable)}.`);
    else if (c.type === 'bar') add(`GRAPH /BAR(SIMPLE)=COUNT BY ${V(c.variable)}.`);
    else if (c.type === 'groupedBar' && c.group) add(`GRAPH /BAR(GROUPED)=COUNT BY ${V(c.variable)} BY ${V(c.group)}.`);
    else if (c.type === 'boxplot') add(c.group
      ? `EXAMINE VARIABLES=${V(c.variable)} BY ${V(c.group)} /PLOT=BOXPLOT /STATISTICS=NONE /MISSING=LISTWISE /NOTOTAL.`
      : `EXAMINE VARIABLES=${V(c.variable)} /PLOT=BOXPLOT /STATISTICS=NONE /MISSING=LISTWISE /NOTOTAL.`);
    else if (c.type === 'scatter' && c.group) add(`GRAPH /SCATTERPLOT(BIVAR)=${V(c.group)} WITH ${V(c.variable)} /MISSING=LISTWISE.`);
    else if (c.type === 'line') add(spssComment('رسم متوسطات القياسات المتكررة يحتاج إعادة هيكلة البيانات أو Chart Builder في SPSS؛ استخدم MEANS التالي للتحقق من المتوسطات'),
      `MEANS TABLES=${[c.variable, c.group].filter(Boolean).map(V).join(' ')} /CELLS=MEAN COUNT.`);
    else add(spssComment('لا مقابل GRAPH مباشر موثق لهذا الرسم؛ استخدم Chart Builder أو سكربت R الخاص'));
  });

  if (state.sampleSize) {
    add('', spssComment('حجم العينة: توثيق المدخلات والنتيجة والصيغة'),
        spssComment(`النوع: ${state.sampleSize.type}`),
        spssComment(`المدخلات: ${JSON.stringify(state.sampleSize.inputs)}`),
        spssComment(`النتيجة: ${JSON.stringify(state.sampleSize.result)}`),
        spssComment(state.sampleSize.formula),
        spssComment('لا يوجد مقابل syntax أساسي موحد لكل تصميمات حجم العينة في SPSS؛ استخدم Power Analysis في إصدارك إن توفرت أو سكربت R الخاص، ولا تعتبر هذه التعليقات حسابًا منفذًا في SPSS'));
  }
  add('', spssComment('راجع النتائج مقابل بروتوكول الدراسة قبل النشر؛ هذا syntax مساعد إعادة إنتاج وليس بديلًا عن مراجعة إحصائي'));
  return lines.join('\n') + '\n';
}
function exportSPSS() {
  audit('exported', { kind: 'spss-syntax-private' });
  download('statmed-analysis.sps', '\uFEFF' + spssScript(), 'text/plain;charset=utf-8');
}
function privatePackageFiles() {
  return [
    { name: 'statmed-analysis.R', content: rScript(), type: 'text/plain;charset=utf-8' },
    { name: 'statmed-analysis.sps', content: '\uFEFF' + spssScript(), type: 'text/plain;charset=utf-8' },
    { name: 'statmed-analysis-plan.json', content: JSON.stringify(analysisPlan(), null, 2), type: 'application/json' },
    { name: 'statmed-audit-log.json', content: JSON.stringify({
      statmedVersion: VERSION, exportedAt: new Date().toISOString(),
      note: 'Actions and choices only; no raw data values are recorded.',
      auditTrail: state.audit,
    }, null, 2), type: 'application/json' },
  ];
}
function exportPrivatePackage() {
  audit('exported', { kind: 'private-reanalysis-package' });
  const files = privatePackageFiles();
  files.forEach((f, i) => setTimeout(() => download(f.name, f.content, f.type), i * 350));
}

function exportR() { audit('exported', { kind: 'r-script' }); download('statmed-analysis.R', rScript(), 'text/plain;charset=utf-8'); }
function methodsHTML() {
  return `<h2>Methods &amp; validation</h2>
  <p>All computations ran locally in the browser with StatMed v${VERSION} (deterministic; the only randomised step is the Monte Carlo fallback of the Fisher–Freeman–Halton test for tables too large to enumerate, which uses a fixed seed, states the number of replications and seed in its result, and is reported as an estimate rather than an exact p-value).
  Numeric variables are summarised as mean (sample SD, n−1), median [Q1–Q3] and range; categorical variables as n (%).
  Two-group numeric comparisons report Levene's test for equality of variances (mean-centred, with the median-centred
  Brown-Forsythe variant), both the Welch and the pooled-variance Student t-test with effect sizes, an explicit
  recommendation of which t-test to use, and Mann-Whitney U; the Wilcoxon signed-rank and Mann-Whitney tests use exact
  conditional p-values for small samples without ties and the tie- and continuity-corrected normal approximation otherwise
  (as R does); proportions are compared with
  chi-square / Fisher's exact test with odds ratios, risk ratios and risk differences (95% CIs); for contingency tables larger
  than 2 x 2 the Fisher–Freeman–Halton exact conditional test is available, is chosen automatically when any expected count is
  below 5 (or on request), is computed by enumerating the tables with fixed margins while they stay within the enumeration
  limit and by Monte Carlo (fixed seed, replications and standard error reported) beyond it, and after a significant omnibus
  test is followed by pairwise level-against-level comparisons on 2 x k sub-tables with Holm and Bonferroni adjusted p-values,
  small-expected-count warnings and the exact conditional p-value reported for pairs with small cells. Multi-group comparisons use
  one-way ANOVA and Kruskal-Wallis; associations use Pearson and Spearman correlation; paired data use paired t-test and
  Wilcoxon signed-rank. The expanded catalog also includes one-sample t/Wilcoxon, exact binomial, McNemar, Cochran Q,
  Friedman with Wilcoxon-Holm post-hoc, repeated-measures ANOVA with Mauchly/Greenhouse-Geisser, two-way ANOVA (Type II),
  ANCOVA with slope-homogeneity check, Tukey HSD and Dunn-Holm post-hoc, ROC/AUC with DeLong CI and user/Youden cut-offs,
  Cohen kappa (95% CI from the Fleiss-Cohen-Everitt large-sample variance), ICC forms, and Bland-Altman agreement.
  p-values are shown with at least three significant digits, as <0.001 when smaller, and with four decimals between
  0.045 and 0.055 so that values either side of 0.05 are not rounded into "0.050". Logistic and linear regression use user-selected predictors only;
  identifier columns are excluded. Mixed-effects models, meta-analysis, multiple imputation and propensity methods are out of scope.
  Survival analysis uses Kaplan-Meier estimates (Greenwood standard errors, log-log 95% CIs), the two-group log-rank test, and Cox proportional hazards regression with Efron ties, hazard ratios (95% CIs), likelihood-ratio/score/Wald tests, Harrell concordance, and an approximate scaled-Schoenfeld proportional-hazards diagnostic (the exported R script runs survival::cox.zph). Clinical plausibility warnings flag values outside broad ranges for common variables and never alter data. Questionnaire reliability is Cronbach's alpha with corrected item-total correlations, domain/total scores, and user-specified missing-item handling (complete case or prorating) and cut-offs. Sample-size calculations use the
  t-based two/paired means, normal-approximation proportions, Fisher-z correlation, noncentral-F one-way ANOVA, and
  Schoenfeld survival-event formulas stated in the app, with alpha, power, allocation, dropout and sidedness recorded.
  Logistic-regression sample size is not included. Colour and black-and-white publication-style charts are embedded below.</p>
  <p>StatMed's calculations are tested against reference values from R (base/stats) and scipy/statsmodels on published
  example datasets (e.g. R <em>sleep</em>, <em>PlantGrowth</em>, <em>mtcars</em>) — see VALIDATION.md in the project.
  This tool assists analysis and does not replace review by a statistician or the study protocol. Results describe the
  analysed file; p-values are not measures of clinical importance and no causal claim follows from these tests alone.</p>`;
}
function exportReport() {
  const now = new Date();
  const modelWarn = state.analyses.filter((a) => a.spec && a.spec.warnings && a.spec.warnings.length);
  const varRows = state.headers.map((h) => `<tr><td>${esc(h)}</td><td>${esc(state.varTypes[h])}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
  <title>StatMed Statistical Analysis Report</title>
  <style>body{font-family:Georgia,serif;max-width:820px;margin:32px auto;padding:0 20px;line-height:1.6;color:#1c2b2e}
  h1{color:#083f49}h2{color:#0b5563;border-bottom:1px solid #d7e3e5;padding-bottom:4px}
  table{border-collapse:collapse;width:100%;margin:10px 0;font-size:14px}
  th{background:#0b5563;color:#fff;padding:7px 9px;text-align:left}td{border-bottom:1px solid #d7e3e5;padding:6px 9px}
  .interp{background:#e6f2f4;padding:9px 12px;border-radius:8px}.warn{background:#fff8e6;padding:9px 12px;border-radius:8px}
  .warn-block{background:#fff8e6;border:2px solid #c8912a;border-radius:9px;padding:10px 14px;margin:10px 0}
  .warn-block .warn-title{margin:0 0 6px;font-weight:bold;color:#7a4b00}.warn-block ul{margin:0 0 0 18px;padding:0}
  .result{border:1px solid #d7e3e5;border-radius:10px;padding:12px 16px;margin:12px 0}</style></head><body>
  <h1>Statistical Analysis Report</h1>
  <p><em>Generated by StatMed v${VERSION} on ${now.toLocaleString('en-GB')}. All computations ran in the browser on the analyst's device; no data was sent anywhere. Results are presented in an APA-style format (estimates with 95% CIs and exact p-values where applicable); this is not a guarantee of full APA/journal compliance.</em></p>
  ${modelWarn.length ? `<div class="warn"><strong>Model warnings (${modelWarn.length} ${modelWarn.length === 1 ? 'analysis' : 'analyses'}):</strong> the fitted model(s) below carry reliability warnings (separation, non-convergence or events-per-variable). Read the "Model diagnostics and warnings" section before using any estimate from them.</div>` : ''}
  ${state.study && (state.study.researchQuestion || state.study.primaryObjective) ? `<h2>Study setup</h2>
  <table><tr><th>Item</th><th>Detail</th></tr>
  ${[['Research question', state.study.researchQuestion], ['Primary objective', state.study.primaryObjective],
     ['Secondary objectives', state.study.secondaryObjectives], ['Design', state.study.design],
     ['Population', state.study.population], ['Exposure/intervention', state.study.exposure],
     ['Comparator', state.study.comparator], ['Primary outcome', state.study.primaryOutcome],
     ['Primary outcome type', state.study.primaryOutcomeType], ['Secondary outcomes', state.study.secondaryOutcomes],
     ['Possible confounders', state.study.confounders]]
     .filter(([, v]) => v).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}
  </table>
  ${state.suggestedPlan ? `<p><strong>Suggested analysis plan (${state.planApproved ? 'approved by analyst' : 'not formally approved'}):</strong></p>
  <ol>${state.suggestedPlan.items.map((it) => `<li>${esc(it.title)} — ${esc(it.rationale)}</li>`).join('')}</ol>` : ''}` : ''}
  <h2>1. Data</h2>
  <table><tr><th>Item</th><th>Value</th></tr>
  <tr><td>File</td><td>${esc(state.fileName)}</td></tr>
  <tr><td>Sheet</td><td>${esc(state.sheetName)}</td></tr>
  ${state.sha256 ? `<tr><td>SHA-256 of original file</td><td style="word-break:break-all">${esc(state.sha256)}</td></tr>` : ''}
  <tr><td>Rows before cleaning</td><td>${state.rowsBefore}</td></tr>
  <tr><td>Rows analysed</td><td>${rows().length}</td></tr>
  <tr><td>Columns</td><td>${state.headers.length}</td></tr></table>
  <h2>2. Variable definitions</h2>
  <table><tr><th>Column</th><th>Type / role</th></tr>${varRows}</table>
  <p>Identifier and ignored columns were excluded from all analyses.</p>
  <h2>3. Data cleaning log</h2>
  <ol>${state.cleanLog.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
  <h2>4. Descriptive statistics</h2>
  ${descriptivesHTML(rows())}
  <h2>5. Table 1${state.table1Group ? ' by ' + esc(state.table1Group) : ''}</h2>
  ${table1HTML(state.table1Group)}
  ${(state.charts || []).length ? `<h2>Figures</h2>${state.charts.map((c, i) => `<div class="result"><h3>Figure ${i + 1}. ${esc(c.type)} — ${esc(c.variable)}${c.group ? ' by ' + esc(c.group) : ''} (n=${c.n}, ${esc(c.palette)})</h3>${c.svg}</div>`).join('')}` : ''}
  <h2>6. Analyses performed</h2>
  ${state.analyses.length ? state.analyses.map((a, i) => `<div class="result"><h3>${i + 1}. ${esc(a.title)}</h3>${a.html}</div>`).join('') : '<p>No inferential analyses were run.</p>'}
  ${modelWarn.length ? `<h2>Model diagnostics and warnings</h2>
  <p>These warnings come from the fitted model(s). They are listed here in full because they affect how the estimates may be used.</p>
  <ul>${modelWarn.map((a) => `<li><strong>${esc(a.title)}</strong><ul>${a.spec.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></li>`).join('')}</ul>` : ''}
  ${state.quest ? `<h2>7. Questionnaire reliability</h2><div class="result">${state.quest.html}</div>` : ''}
  ${state.sampleSize ? `<h2>${state.quest ? '8' : '7'}. Sample size</h2><p>Design: ${esc(state.sampleSize.type)}; inputs: ${esc(JSON.stringify(state.sampleSize.inputs))}; result: ${esc(JSON.stringify(state.sampleSize.result))}. ${esc(state.sampleSize.formula)}</p>` : ''}
  ${state.clinicalWarnings.length ? `<h2>Clinical plausibility warnings</h2>
  <p>Values outside broad plausible ranges were flagged for review only; no values were deleted or changed automatically. Units and age groups must be checked.</p>
  <table><tr><th>Column</th><th>Range</th><th>Out of range</th></tr>
  ${state.clinicalWarnings.map((w) => `<tr><td>${esc(w.column)} (${esc(w.label)})</td><td>${fmt(w.min)}–${fmt(w.max)} ${esc(w.unit || '')}</td><td>${w.outOfRangeCount} of ${w.n}</td></tr>`).join('')}
  </table>` : ''}
  ${reportingSummary() ? `<h2>Reporting checklist (abridged aid)</h2>
  <p>${esc(reportingSummary().name)}: ${reportingSummary().done}/${reportingSummary().total} items marked done.
  This is an abridged memory aid, not the official checklist; consult ${esc(reportingSummary().officialUrl)}.</p>
  <ul>${reportingSummary().items.map((it) => `<li>${it.done ? '☑' : '☐'} ${esc(it.item)}</li>`).join('')}</ul>` : ''}
  <h2>Audit trail</h2>
  <p>Actions and choices recorded in this session (no raw data values):</p>
  <ol>${state.audit.map((a) => `<li>${esc(a.at)} (+${a.elapsedSeconds}s) — ${esc(a.event)} ${esc(JSON.stringify(a.details))}</li>`).join('')}</ol>
  ${methodsHTML()}
  <h2>Limitations</h2>
  <ul>
    <li>Results describe this file; generalisation depends on the sampling design, which the app cannot verify.</li>
    <li>Missing-data handling followed the analyst's recorded choice; other choices would change estimates.</li>
    <li>Multiple analyses on one dataset inflate false-positive risk; no correction is applied unless stated.</li>
    <li>Regression estimates are adjusted associations for the selected predictors, not causal effects.</li>
    <li>Review all numbers against the study protocol before publication.</li>
  </ul>
  <p><em>Reproducibility: the accompanying analysis-plan.json records every choice, and the R script repeats the same steps on the original file.</em></p>
  </body></html>`;
  audit('exported', { kind: 'word-report' });
  download('statmed-report.doc', '\uFEFF' + html, 'application/msword;charset=utf-8');
}


/* ---------- PWA install (independent StatMed identity) ---------- */
let deferredInstallPrompt = null;
function initPWA() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline is an enhancement */ });
  }
  const btn = $('installBtn'), hint = $('installHint');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btn) btn.classList.remove('hidden');
    if (hint) hint.textContent = 'يمكن تثبيت StatMed كتطبيق على هذا الجهاز للعمل دون اتصال بعد أول تحميل.';
  });
  if (btn) btn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice.catch(() => null);
    audit('pwa_install_prompt', { outcome: choice ? choice.outcome : 'unknown' });
    deferredInstallPrompt = null;
    btn.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => {
    audit('pwa_installed', {});
    if (btn) btn.classList.add('hidden');
    if (hint) hint.textContent = '✅ ثُبّت StatMed كتطبيق على هذا الجهاز.';
  });
}

/* ---------- Init ---------- */
function init() {
  const dz = $('dropZone'), fi = $('fileInput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { if (fi.files[0]) handleFile(fi.files[0]); fi.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
  $('sheetSelect').addEventListener('change', (e) => loadSheet(e.target.value));
  $('sampleBtn').addEventListener('click', loadSampleData);
  $('startOverBtn').addEventListener('click', () => location.reload());
  $('applyCleanBtn').addEventListener('click', applyCleaning);
  $('table1Btn').addEventListener('click', () => {
    state.table1Group = $('table1Group').value;
    $('table1Box').innerHTML = table1HTML(state.table1Group);
  });
  $('chartBtn').addEventListener('click', drawChart);
  $('chartPngBtn').addEventListener('click', downloadChartPNG);
  $('chartSvgBtn').addEventListener('click', () => download('statmed-chart.svg', currentChartSVG, 'image/svg+xml'));
  $('analysisType').addEventListener('change', renderAnalysisFields);
  $('runAnalysisBtn').addEventListener('click', runAnalysis);
  $('questBtn').addEventListener('click', runQuestionnaire);
  $('ssType').addEventListener('change', renderSSFields);
  $('ssBtn').addEventListener('click', runSampleSize);
  $('exportReportBtn').addEventListener('click', exportReport);
  $('exportResultsCsvBtn').addEventListener('click', exportResultsCSV);
  $('exportCleanCsvBtn').addEventListener('click', exportCleanedCSV);
  $('exportRBtn').addEventListener('click', exportR);
  if ($('exportSPSSBtn')) $('exportSPSSBtn').addEventListener('click', exportSPSS);
  if ($('exportPrivatePackageBtn')) $('exportPrivatePackageBtn').addEventListener('click', exportPrivatePackage);
  const planBtn = $('exportPlanBtn');
  if (planBtn) planBtn.addEventListener('click', exportPlan);
  if ($('exportAuditBtn')) $('exportAuditBtn').addEventListener('click', exportAudit);
  if ($('saveStudyBtn')) $('saveStudyBtn').addEventListener('click', () => {
    collectStudy(); audit('study_setup_saved', { design: state.study.design, outcomeType: state.study.primaryOutcomeType });
    $('suggestedPlanBox').innerHTML = '<p class="hint">✅ حُفظ إعداد الدراسة. ارفعي الملف واربطي الأعمدة ثم اطلبي خطة مقترحة.</p>';
  });
  if ($('suggestPlanBtn')) $('suggestPlanBtn').addEventListener('click', suggestPlan);
  if ($('approvePlanBtn')) $('approvePlanBtn').addEventListener('click', approvePlan);
  if ($('runPlanBtn')) $('runPlanBtn').addEventListener('click', runApprovedPlan);
  if ($('reportingGuideline')) $('reportingGuideline').addEventListener('change', renderReporting);
  // Suggest reporting guideline from study design (visible, user can change)
  if ($('studyDesign')) $('studyDesign').addEventListener('change', (e) => {
    const map = { 'cross-sectional': 'STROBE', cohort: 'STROBE', 'case-control': 'STROBE',
      rct: 'CONSORT', 'systematic-review': 'PRISMA' };
    if (map[e.target.value] && $('reportingGuideline') && !$('reportingGuideline').value) {
      $('reportingGuideline').value = map[e.target.value]; renderReporting();
    }
  });
  initPWA();
  renderSSFields();
}
document.addEventListener('DOMContentLoaded', init);
