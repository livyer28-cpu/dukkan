/* دكان — محوّل PDF إلى DXF (واجهة الصفحة) — رخصة MIT */
import * as pdfjsLib from './pdf.min.mjs';
import { pathsToSegments, buildDxf } from './core.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 40;
const MB = 1024 * 1024;

const $ = (id) => document.getElementById(id);
const drop = $('drop');
const pick = $('pick');
const convertBtn = $('convert');
const resetBtn = $('reset');
const statusEl = $('status');
const barWrap = $('bar');
const barFill = barWrap.querySelector('i');
const errEl = $('err');
const resultEl = $('result');
const statsEl = $('stats');
const warnEl = $('warn');
const downloadEl = $('download');

let currentFile = null;
let lastUrl = null;
let busy = false;

const fmtSize = (b) => {
  if (b < MB) return (b / 1024).toFixed(0) + ' كيلوبايت';
  return fmtMB(b) + ' ميجا';
};
const fmtMB = (b) => (b / MB).toFixed(b >= 10 * MB ? 0 : 1);
const arNum = (n) => Number(n).toLocaleString('ar-EG');

function showErr(msg) {
  errEl.textContent = msg;
  errEl.style.display = 'block';
}
function clearErr() {
  errEl.textContent = '';
  errEl.style.display = 'none';
}
function setStatus(msg) {
  statusEl.textContent = msg;
}
function progress(p) {
  barWrap.style.display = p == null ? 'none' : 'block';
  if (p != null) barFill.style.width = Math.round(p * 100) + '%';
}
function setBusy(b) {
  busy = b;
  convertBtn.disabled = b || !currentFile;
  resetBtn.disabled = b || (!currentFile && resultEl.style.display !== 'block');
  drop.style.pointerEvents = b ? 'none' : 'auto';
  drop.style.opacity = b ? '.6' : '1';
}

function resetAll() {
  currentFile = null;
  pick.value = '';
  clearErr();
  progress(null);
  resultEl.style.display = 'none';
  statsEl.innerHTML = '';
  warnEl.textContent = '';
  if (lastUrl) { URL.revokeObjectURL(lastUrl); lastUrl = null; }
  downloadEl.removeAttribute('href');
  setStatus('مفيش ملف مختار.');
  setBusy(false);
  convertBtn.disabled = true;
  resetBtn.disabled = true;
}

function chooseFile(file) {
  clearErr();
  resultEl.style.display = 'none';
  statsEl.innerHTML = '';
  warnEl.textContent = '';
  if (lastUrl) { URL.revokeObjectURL(lastUrl); lastUrl = null; }
  currentFile = null;
  convertBtn.disabled = true;

  if (!file) { setStatus('مفيش ملف مختار.'); return; }

  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    setStatus('الملف المختار مش PDF.');
    showErr('الملف المختار مش PDF. الأداة دي بتقبل ملفات PDF بس.');
    return;
  }
  if (file.size > MAX_BYTES) {
    setStatus('الملف أكبر من الحد المسموح.');
    showErr('الملف حجمه ' + fmtMB(file.size) + ' ميجا، والحد الأقصى ' + MAX_BYTES / MB +
      ' ميجا. التحويل ما بدأش خالص — قسّم الملف أو صغّره وجرب تاني.');
    return;
  }
  if (file.size === 0) {
    setStatus('الملف فاضي.');
    showErr('الملف فاضي (٠ بايت). اختار ملف تاني.');
    return;
  }

  currentFile = file;
  setStatus('جاهز: ' + file.name + ' — ' + fmtSize(file.size) + '. دوس «حوّل لـDXF».');
  convertBtn.disabled = false;
  resetBtn.disabled = false;
}

async function convert() {
  if (!currentFile || busy) return;
  clearErr();
  setBusy(true);
  resultEl.style.display = 'none';
  progress(0);
  setStatus('بيفتح الملف…');

  const t0 = performance.now();
  let doc = null;
  try {
    const buf = await currentFile.arrayBuffer();
    doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  } catch (e) {
    progress(null);
    setStatus('مش قادر أفتح الملف.');
    showErr('مش قادر أفتح الملف ده. ممكن يكون تالف، أو متحمي بكلمة سر، أو مش PDF سليم.');
    setBusy(false);
    return;
  }

  if (doc.numPages > MAX_PAGES) {
    const n = doc.numPages;
    await doc.destroy();
    progress(null);
    setStatus('الملف فيه صفحات أكتر من الحد.');
    showErr('الملف فيه ' + arNum(n) + ' صفحة، والحد الأقصى ' + arNum(MAX_PAGES) +
      ' صفحة. التحويل ما بدأش خالص — قسّم الملف وجرب تاني.');
    setBusy(false);
    return;
  }

  const codes = {
    save: pdfjsLib.OPS.save, restore: pdfjsLib.OPS.restore, transform: pdfjsLib.OPS.transform,
    constructPath: pdfjsLib.OPS.constructPath, clip: pdfjsLib.OPS.clip, eoClip: pdfjsLib.OPS.eoClip,
    endPath: pdfjsLib.OPS.endPath,
    moveTo: pdfjsLib.OPS.moveTo, lineTo: pdfjsLib.OPS.lineTo, curveTo: pdfjsLib.OPS.curveTo,
    curveTo2: pdfjsLib.OPS.curveTo2, curveTo3: pdfjsLib.OPS.curveTo3,
    closePath: pdfjsLib.OPS.closePath, rectangle: pdfjsLib.OPS.rectangle,
    fill: pdfjsLib.OPS.fill, eoFill: pdfjsLib.OPS.eoFill,
  };

  const pages = [];
  const emptyPages = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      setStatus('بيحوّل الصفحة ' + arNum(p) + ' من ' + arNum(doc.numPages) + '…');
      const page = await doc.getPage(p);
      const ol = await page.getOperatorList();
      const r = pathsToSegments(ol.fnArray, ol.argsArray, codes, page.view);
      if (!r.segs.length) emptyPages.push(p);
      pages.push({ view: page.view, segs: r.segs });
      page.cleanup();
      progress(p / doc.numPages);
      await new Promise((res) => setTimeout(res, 0));
    }
  } catch (e) {
    progress(null);
    setStatus('التحويل وقف في نص الطريق.');
    showErr('حصلت مشكلة وأنا بقرا صفحات الملف: ' + (e && e.message ? e.message : 'خطأ غير معروف') + '. جرّب ملف تاني.');
    if (doc) await doc.destroy();
    setBusy(false);
    return;
  }
  await doc.destroy();

  const out = buildDxf(pages, { gapMm: 20 });
  const ms = Math.round(performance.now() - t0);

  if (!out.count) {
    progress(null);
    setStatus('خلص — بس مفيش رسومات متجهة.');
    showErr('الملف اتقرا، بس مفيش فيه رسومات متجهة تتحوّل. أغلب الاحتمال إن الصفحات صور مسكانر. الأداة بتحوّل الرسومات المتجهة بس.');
    setBusy(false);
    return;
  }

  const blob = new Blob([out.dxf], { type: 'application/dxf' });
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  const base = currentFile.name.replace(/\.pdf$/i, '');
  downloadEl.href = lastUrl;
  downloadEl.download = base + '.dxf';

  const sizeKb = arNum(Math.round(blob.size / 1024));
  statsEl.innerHTML =
    '<div><b>' + arNum(out.count) + '</b><small>خط في الـDXF</small></div>' +
    '<div><b>' + arNum(pages.length) + '</b><small>صفحة اتحوّلت</small></div>' +
    '<div><b>' + arNum(out.layers.length) + '</b><small>طبقة (صفحة)</small></div>' +
    '<div><b>' + sizeKb + '</b><small>كيلوبايت في الملف</small></div>';

  let warn = 'المقاسات بالمليمتر (١ نقطة PDF = ١/٧٢ بوصة). الخطوط بلون واحد، والنصوص اللي بفونت مش بتتحوّل.';
  if (emptyPages.length) {
    warn += ' صفحات مالهاش رسومات متجهة: ' + emptyPages.map(arNum).join('، ') + '.';
  }
  warnEl.textContent = warn;

  resultEl.style.display = 'block';
  progress(null);
  setStatus('خلص في ' + arNum(ms) + ' مللي ثانية. الملف جاهز للتنزيل.');
  setBusy(false);
}

drop.addEventListener('click', () => pick.click());
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } });
pick.addEventListener('change', (e) => chooseFile(e.target.files && e.target.files[0]));
convertBtn.addEventListener('click', convert);
resetBtn.addEventListener('click', resetAll);

['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
  e.preventDefault(); drop.classList.add('hot');
}));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
  e.preventDefault(); drop.classList.remove('hot');
}));
drop.addEventListener('drop', (e) => {
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) chooseFile(f);
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
