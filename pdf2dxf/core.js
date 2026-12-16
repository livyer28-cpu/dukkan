/* دكان — محوّل PDF إلى DXF
 * قلب التحويل: استخراج المسارات المتجهة من صفحات PDF وكتابتها كملف DXF.
 * الكود ده مكتوب لصفحة دكان، ومتاح تحت رخصة MIT.
 */

/* ضرب مصفوفتين تحويل بصيغة PDF (صف × مصفوفة): النتيجة p * m1 * m2 */
export function matMul(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

export function matApply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/* نقاط منحنى بيزييه التكعيبي مسطّحة لخطوط مستقيمة */
function flattenCubic(p0, p1, p2, p3, out) {
  const approx = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) +
    Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
    Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const n = Math.max(4, Math.min(64, Math.ceil(approx / 1.2)));
  let prev = p0;
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    const p = [
      a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
      a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    ];
    out.push([prev, p]);
    prev = p;
  }
  return prev;
}

/* تحويل قائمة عمليات pdf.js إلى قطع مستقيمة في إحداثيات الصفحة (نقاط PDF) */
export function pathsToSegments(fnArray, argsArray, codes, view) {
  const segs = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  const push = (a, b) => {
    const pa = matApply(ctm, a[0], a[1]);
    const pb = matApply(ctm, b[0], b[1]);
    if (!isFinite(pa[0]) || !isFinite(pb[0])) return;
    if (pa[0] === pb[0] && pa[1] === pb[1]) return;
    segs.push(pa[0], pa[1], pb[0], pb[1]);
    if (pa[0] < minX) minX = pa[0];
    if (pa[0] > maxX) maxX = pa[0];
    if (pb[0] < minX) minX = pb[0];
    if (pb[0] > maxX) maxX = pb[0];
    if (pa[1] < minY) minY = pa[1];
    if (pa[1] > maxY) maxY = pa[1];
    if (pb[1] < minY) minY = pb[1];
    if (pb[1] > maxY) maxY = pb[1];
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === codes.save) { stack.push(ctm.slice()); continue; }
    if (fn === codes.restore) { const m = stack.pop(); if (m) ctm = m; continue; }
    if (fn === codes.transform) { ctm = matMul(args, ctm); continue; }
    if (fn !== codes.constructPath) continue;

    // العملية اللي بعد المسار بتقول هنرسمه إزاي
    const next = fnArray[i + 1];
    if (next === codes.clip || next === codes.eoClip || next === codes.endPath) continue;

    const ops = args[0];
    const coords = args[1];
    const local = [];
    let cur = null, start = null, j = 0;
    for (let k = 0; k < ops.length; k++) {
      const op = ops[k];
      if (op === codes.rectangle) {
        const x = coords[j++], y = coords[j++], w = coords[j++], h = coords[j++];
        const a = [x, y], b = [x + w, y], c = [x + w, y + h], d = [x, y + h];
        local.push([a, b], [b, c], [c, d], [d, a]);
        cur = a; start = a;
      } else if (op === codes.moveTo) {
        cur = [coords[j++], coords[j++]];
        start = cur;
      } else if (op === codes.lineTo) {
        const p = [coords[j++], coords[j++]];
        if (cur) local.push([cur, p]);
        cur = p;
      } else if (op === codes.curveTo) {
        const c1 = [coords[j++], coords[j++]];
        const c2 = [coords[j++], coords[j++]];
        const p = [coords[j++], coords[j++]];
        if (cur) cur = flattenCubic(cur, c1, c2, p, local);
        else cur = p;
      } else if (op === codes.curveTo2) {
        const c2 = [coords[j++], coords[j++]];
        const p = [coords[j++], coords[j++]];
        if (cur) cur = flattenCubic(cur, cur, c2, p, local);
        else cur = p;
      } else if (op === codes.curveTo3) {
        const c1 = [coords[j++], coords[j++]];
        const p = [coords[j++], coords[j++]];
        if (cur) cur = flattenCubic(cur, c1, p, p, local);
        else cur = p;
      } else if (op === codes.closePath) {
        if (cur && start) local.push([cur, start]);
        cur = start;
      }
    }

    // مستطيل التعبئة اللي بيغطي الصفحة كلها مش جزء من الرسم
    if (local.length && (next === codes.fill || next === codes.eoFill)) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [a, b] of local) {
        for (const p of [a, b]) {
          if (p[0] < x0) x0 = p[0];
          if (p[0] > x1) x1 = p[0];
          if (p[1] < y0) y0 = p[1];
          if (p[1] > y1) y1 = p[1];
        }
      }
      const pw = view[2] - view[0], ph = view[3] - view[1];
      if (pw > 0 && ph > 0 && (x1 - x0) * (y1 - y0) >= 0.95 * pw * ph) continue;
    }

    for (const [a, b] of local) push(a, b);
  }

  return {
    segs: segs,
    bbox: segs.length ? { minX, minY, maxX, maxY } : null,
  };
}

function num(v) {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
}

/* كتابة ملف DXF (R12) — كل صفحة على طبقة لوحدها، والوحدات مليمتر */
export function buildDxf(pages, opts = {}) {
  const gap = opts.gapMm == null ? 20 : opts.gapMm;
  const scale = 25.4 / 72; // نقاط PDF → مليمتر
  const entities = [];
  let offsetX = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const layers = [];

  pages.forEach((page, idx) => {
    const layer = 'PAGE_' + (idx + 1);
    if (!page || !page.segs || !page.segs.length) return;
    layers.push(layer);
    const view = page.view;
    const dx = -view[0] * scale + offsetX;
    const dy = -view[1] * scale;
    const s = page.segs;
    for (let i = 0; i < s.length; i += 4) {
      const x1 = s[i] * scale + dx, y1 = s[i + 1] * scale + dy;
      const x2 = s[i + 2] * scale + dx, y2 = s[i + 3] * scale + dy;
      entities.push(
        '0\nLINE\n8\n' + layer + '\n' +
        '10\n' + num(x1) + '\n20\n' + num(y1) + '\n30\n0.0\n' +
        '11\n' + num(x2) + '\n21\n' + num(y2) + '\n31\n0.0\n'
      );
      if (x1 < minX) minX = x1;
      if (x2 < minX) minX = x2;
      if (x1 > maxX) maxX = x1;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y2 < minY) minY = y2;
      if (y1 > maxY) maxY = y1;
      if (y2 > maxY) maxY = y2;
    }
    offsetX += (view[2] - view[0]) * scale + gap;
  });

  if (!entities.length) return { dxf: '', count: 0, layers: [], bbox: null };

  let out = '';
  out += '0\nSECTION\n2\nHEADER\n';
  out += '9\n$ACADVER\n1\nAC1009\n';
  out += '9\n$INSUNITS\n70\n4\n';
  out += '9\n$EXTMIN\n10\n' + num(minX) + '\n20\n' + num(minY) + '\n30\n0.0\n';
  out += '9\n$EXTMAX\n10\n' + num(maxX) + '\n20\n' + num(maxY) + '\n30\n0.0\n';
  out += '0\nENDSEC\n';

  out += '0\nSECTION\n2\nTABLES\n';
  out += '0\nTABLE\n2\nLAYER\n70\n' + layers.length + '\n';
  for (const name of layers) {
    out += '0\nLAYER\n2\n' + name + '\n70\n0\n62\n7\n6\nCONTINUOUS\n';
  }
  out += '0\nENDTAB\n0\nENDSEC\n';

  out += '0\nSECTION\n2\nENTITIES\n';
  out += entities.join('');
  out += '0\nENDSEC\n0\nEOF\n';

  return {
    dxf: out,
    count: entities.length,
    layers,
    bbox: { minX, minY, maxX, maxY },
  };
}
