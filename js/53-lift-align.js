/* 53-lift-align.js — 최종 가닥을 lift0(사진에서 막 올린 가닥)에 맞춰 마지막 정렬 (2026-11-29)
   ─────────────────────────────────────────────────────────────────
   왜: lift0는 사진에서 바로 올린 값이라 "사진 속 자리"의 정답에 가장 가깝다. 그 뒤 다시 기르기·마감 단계를 거치며
       머리 전체가 조금씩 밀리거나 돈다. 그런데 점마다 lift0로 끌어당기면 컷·컬·스타일링이 지워진다.
   그래서: <b>모양은 그대로 두고 자세만</b> 맞춘다 — 회전 R · 이동 t · 균일 배율 s 하나씩(유사 변환).
     p' = s·R·(p − cF) + cL      (cF·cL = 짝지은 뿌리들의 무게중심)

   짝 찾기: 뿌리(pts[0])끼리 최근접 이웃. 뿌리는 시술로 거의 안 움직여서 짝이 안정적이다.
            (52번이 carry를 꺼 둬서 final 점엔 꼬리표가 없다 → 꼬리표 대신 뿌리 위치로 짝짓는다.)
   풀기:    Horn 사원수 방법(4×4 대칭행렬 고유벡터, Jacobi) + 배율. 이상치(거리 상위 TRIM)를 빼며 ICP 최대 ITER번(잔차가 0.005cm 넘게 안 줄면 멈춤).
   안전장치:
     · 회전 MAX_DEG°, 배율 1±MAX_SCALE, 이동 MAX_MOVE_CM 를 넘으면 버림(진단이 이상한 것)
     · 사진 마스크 F1(52 LIFT_CSV 채점)이 정렬 후 MIN_GAIN 이상 오르지 않으면 버림
   계산 시점: 새 lift0가 들어온 뒤 처음 오는 <b>전체</b> computeAdjustedHair3DStrands() 한 번에서만 맞춘다.
             그 뒤 호출은 저장된 변환만 곱한다(점 수에 비례 · 원본 점 객체는 안 건드리고 새 배열을 만듦).

   콘솔: LIFT_ALIGN.on=false(끄기) · LIFT_ALIGN.refit()(다시 맞춤) · LIFT_ALIGN.lines()(상태) · LIFT_ALIGN.reset()(변환 지움)
*/
var LIFT_ALIGN = (function () {
  'use strict';
  var TAG = '[lift0 정렬]';
  var A = {
    on: true,
    ITER: 30, TRIM: 0.10,
    MAX_DEG: 15, MAX_SCALE: 0.10, MAX_MOVE_CM: 3,
    MIN_GAIN: 0.002,          // F1이 이만큼은 올라야 채택
    xf: null,                 // 채택된 변환 { R(9), s, cF, cL }
    last: null,               // 마지막 맞춤 결과(채택 여부와 상관없이)
    dirty: true,
    _snapN: -1
  };

  function ptsOf(st) { return (st && (st.pts || st.points)) || (Array.isArray(st) ? st : null); }
  function cmPer() { var cm = null; try { cm = modelCmPerUnit(); } catch (e) {} return cm > 0 ? cm : 16.36; }
  function latestLift() {
    try { var S = LIFT_CSV.snaps; return S.length ? S[S.length - 1] : null; } catch (e) { return null; }
  }

  /* ── 뿌리 모으기 + 격자 해시 ── */
  function roots(strands) {
    var out = [];
    for (var i = 0; i < strands.length; i++) { var P = ptsOf(strands[i]); if (P && P.length) out.push(P[0]); }
    return out;
  }
  function buildGrid(pts, h) {
    var g = new Map();
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], k = Math.floor(p.x / h) + ',' + Math.floor(p.y / h) + ',' + Math.floor(p.z / h);
      var b = g.get(k); if (!b) g.set(k, b = []); b.push(p);
    }
    return { g: g, h: h };
  }
  function nearest(G, q) {
    var h = G.h, ix = Math.floor(q.x / h), iy = Math.floor(q.y / h), iz = Math.floor(q.z / h), best = null, bd = Infinity;
    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) for (var dz = -1; dz <= 1; dz++) {
      var b = G.g.get((ix + dx) + ',' + (iy + dy) + ',' + (iz + dz)); if (!b) continue;
      for (var j = 0; j < b.length; j++) { var p = b[j], d = (p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y) + (p.z - q.z) * (p.z - q.z); if (d < bd) { bd = d; best = p; } }
    }
    return best ? { p: best, d2: bd } : null;
  }

  /* ── 변환 ── */
  function apply(xf, q) {
    var R = xf.R, s = xf.s, x = q.x - xf.cF.x, y = q.y - xf.cF.y, z = q.z - xf.cF.z;
    return { x: s * (R[0] * x + R[1] * y + R[2] * z) + xf.cL.x, y: s * (R[3] * x + R[4] * y + R[5] * z) + xf.cL.y, z: s * (R[6] * x + R[7] * y + R[8] * z) + xf.cL.z };
  }
  function compose(b, a) {   // b∘a (a 먼저)
    var Rb = b.R, Ra = a.R, R = new Array(9);
    for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) R[r * 3 + c] = Rb[r * 3] * Ra[c] + Rb[r * 3 + 1] * Ra[3 + c] + Rb[r * 3 + 2] * Ra[6 + c];
    // b(a(p)) = sb·Rb·(sa·Ra·(p−cFa) + cLa − cFb) + cLb  →  cF=cFa, cL = sb·Rb·(cLa−cFb) + cLb
    var d = { x: a.cL.x - b.cF.x, y: a.cL.y - b.cF.y, z: a.cL.z - b.cF.z };
    var cL = { x: b.s * (Rb[0] * d.x + Rb[1] * d.y + Rb[2] * d.z) + b.cL.x, y: b.s * (Rb[3] * d.x + Rb[4] * d.y + Rb[5] * d.z) + b.cL.y, z: b.s * (Rb[6] * d.x + Rb[7] * d.y + Rb[8] * d.z) + b.cL.z };
    return { R: R, s: a.s * b.s, cF: a.cF, cL: cL };
  }
  var IDENT = function (c) { return { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], s: 1, cF: c, cL: c }; };

  /* 4×4 대칭행렬 최대 고유벡터 (Jacobi) */
  function maxEigVec4(M) {
    var a = M.map(function (r) { return r.slice(); }), V = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
    for (var sweep = 0; sweep < 50; sweep++) {
      var off = 0; for (var i = 0; i < 4; i++) for (var j = i + 1; j < 4; j++) off += a[i][j] * a[i][j];
      if (off < 1e-20) break;
      for (var p = 0; p < 4; p++) for (var q = p + 1; q < 4; q++) {
        if (Math.abs(a[p][q]) < 1e-30) continue;
        var th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (var k = 0; k < 4; k++) { var akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (k = 0; k < 4; k++) { var apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (k = 0; k < 4; k++) { var vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    var bi = 0; for (var m = 1; m < 4; m++) if (a[m][m] > a[bi][bi]) bi = m;
    return [V[0][bi], V[1][bi], V[2][bi], V[3][bi]];
  }

  /* 짝(src→dst)으로 유사 변환 풀기 — Horn 1987 */
  function solve(src, dst) {
    var n = src.length, cF = { x: 0, y: 0, z: 0 }, cL = { x: 0, y: 0, z: 0 }, i;
    for (i = 0; i < n; i++) { cF.x += src[i].x; cF.y += src[i].y; cF.z += src[i].z; cL.x += dst[i].x; cL.y += dst[i].y; cL.z += dst[i].z; }
    cF.x /= n; cF.y /= n; cF.z /= n; cL.x /= n; cL.y /= n; cL.z /= n;
    var Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0, ss = 0, sd = 0;
    for (i = 0; i < n; i++) {
      var ax = src[i].x - cF.x, ay = src[i].y - cF.y, az = src[i].z - cF.z, bx = dst[i].x - cL.x, by = dst[i].y - cL.y, bz = dst[i].z - cL.z;
      Sxx += ax * bx; Sxy += ax * by; Sxz += ax * bz; Syx += ay * bx; Syy += ay * by; Syz += ay * bz; Szx += az * bx; Szy += az * by; Szz += az * bz;
      ss += ax * ax + ay * ay + az * az; sd += bx * bx + by * by + bz * bz;
    }
    var N = [
      [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
      [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
      [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
      [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz]
    ];
    var q = maxEigVec4(N), w = q[0], x = q[1], y = q[2], z = q[3];
    var R = [
      w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y),
      2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x),
      2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z
    ];
    var s = ss > 0 ? Math.sqrt(sd / ss) : 1;   // 대칭 배율(짝 방향에 덜 민감)
    return { R: R, s: s, cF: cF, cL: cL };
  }
  function rotDeg(R) { var c = (R[0] + R[4] + R[8] - 1) / 2; return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI; }

  /* ── 뿌리 ICP ── */
  function fitRoots(finalStrands, liftStrands) {
    var F = roots(finalStrands), L = roots(liftStrands);
    if (F.length < 30 || L.length < 30) return { ok: false, why: '뿌리 부족 (final ' + F.length + ' · lift0 ' + L.length + ')' };
    var cm = cmPer(), G = buildGrid(L, 1.5 / cm);   // 1.5cm 칸
    var c0 = { x: 0, y: 0, z: 0 }; F.forEach(function (p) { c0.x += p.x; c0.y += p.y; c0.z += p.z; }); c0.x /= F.length; c0.y /= F.length; c0.z /= F.length;
    var xf = IDENT(c0), rms0 = null, rms = null, used = 0;
    for (var it = 0; it < A.ITER; it++) {
      var pairs = [];
      for (var i = 0; i < F.length; i++) { var m = apply(xf, F[i]), nn = nearest(G, m); if (nn) pairs.push({ a: m, b: nn.p, d2: nn.d2 }); }
      if (pairs.length < 30) return { ok: false, why: '짝 부족 ' + pairs.length + ' (뿌리끼리 1.5cm 안에 없음 — 좌표계가 다를 수 있음)' };
      pairs.sort(function (u, v) { return u.d2 - v.d2; });
      var keep = pairs.slice(0, Math.max(30, Math.floor(pairs.length * (1 - A.TRIM))));
      var r = Math.sqrt(keep.reduce(function (t, p) { return t + p.d2; }, 0) / keep.length) * cm;
      if (rms0 == null) rms0 = r;
      var step = solve(keep.map(function (p) { return p.a; }), keep.map(function (p) { return p.b; }));
      xf = compose(step, xf); used = keep.length;
      if (rms != null && rms - r < 0.005) { rms = r; break; }
      rms = r;
    }
    // 마지막 잔차
    var e = 0, k = 0; for (var j = 0; j < F.length; j++) { var nn2 = nearest(G, apply(xf, F[j])); if (nn2) { e += nn2.d2; k++; } }
    var moved = apply(xf, xf.cF);
    return {
      ok: true, xf: xf, pairs: used, rmsBefore: rms0, rmsAfter: k ? Math.sqrt(e / k) * cm : rms,
      deg: rotDeg(xf.R), scale: xf.s,
      moveCm: Math.hypot(moved.x - xf.cF.x, moved.y - xf.cF.y, moved.z - xf.cF.z) * cm
    };
  }

  function transformStrands(strands, xf) {
    var out = new Array(strands.length);
    for (var i = 0; i < strands.length; i++) {
      var st = strands[i], P = ptsOf(st);
      if (!P || !st || Array.isArray(st)) { out[i] = st; continue; }
      var Q = new Array(P.length);
      for (var j = 0; j < P.length; j++) {
        var src = P[j], np = Object.assign({}, src), w = apply(xf, src);   // 꼬리표 t 등 다른 필드는 그대로
        np.x = w.x; np.y = w.y; np.z = w.z; Q[j] = np;
      }
      var ns = Object.assign({}, st); if (st.pts) ns.pts = Q; else ns.points = Q;
      out[i] = ns;
    }
    return out;
  }

  function f1Of(strands) {
    try { var ref = LIFT_CSV._refProbe(); if (!ref) return null; return LIFT_CSV._scoreOne(strands, ref).f1; } catch (e) { return null; }
  }

  /* 맞추기 — out(정렬 전 final)을 받아 변환을 정하고 채택 여부를 남긴다 */
  function fit(out) {
    var lift = latestLift();
    if (!lift) { A.last = { ok: false, why: 'lift0 없음' }; return; }
    var r = fitRoots(out, lift.strands);
    r.lift = lift.name; r.at = Date.now();
    if (r.ok) {
      if (r.deg > A.MAX_DEG) { r.ok = false; r.why = '회전 ' + r.deg.toFixed(1) + '° > ' + A.MAX_DEG + '°'; }
      else if (Math.abs(r.scale - 1) > A.MAX_SCALE) { r.ok = false; r.why = '배율 ' + r.scale.toFixed(3) + ' 범위 밖'; }
      else if (r.moveCm > A.MAX_MOVE_CM) { r.ok = false; r.why = '이동 ' + r.moveCm.toFixed(2) + 'cm > ' + A.MAX_MOVE_CM + 'cm'; }
    }
    if (r.ok) {
      var aligned = transformStrands(out, r.xf);
      r.f1Before = f1Of(out); r.f1After = f1Of(aligned);
      if (r.f1Before != null && r.f1After != null && r.f1After - r.f1Before < A.MIN_GAIN) { r.ok = false; r.why = 'F1 안 오름 ' + r.f1Before.toFixed(4) + ' → ' + r.f1After.toFixed(4); }
    }
    A.last = r;
    A.xf = r.ok ? r.xf : null;
    console.log(TAG + ' ' + A.lines().join(' · '));
  }

  A.lines = function () {
    var r = A.last; if (!r) return ['아직 안 맞춤'];
    var L = [(r.ok ? '✔ 채택' : '✖ 버림') + (r.why ? ' (' + r.why + ')' : '') + (r.lift ? ' · 기준 ' + r.lift : '')];
    if (r.deg != null) L.push('회전 ' + r.deg.toFixed(2) + '° · 배율 ' + r.scale.toFixed(4) + ' · 이동 ' + r.moveCm.toFixed(2) + 'cm');
    if (r.rmsBefore != null) L.push('뿌리 RMS ' + r.rmsBefore.toFixed(2) + ' → ' + r.rmsAfter.toFixed(2) + 'cm (짝 ' + r.pairs + ')');
    if (r.f1Before != null) L.push('F1 ' + r.f1Before.toFixed(4) + ' → ' + (r.f1After != null ? r.f1After.toFixed(4) : '–'));
    return L;
  };
  A.refit = function () { A.dirty = true; A.xf = null; try { if (typeof requestRender === 'function') requestRender(); } catch (e) {} return 'refit 예약 — 다음 3D 계산 때 맞춥니다'; };
  A.reset = function () { A.xf = null; A.last = null; A.dirty = false; return '변환 지움(다음 lift0까지 정렬 안 함)'; };

  /* ── computeAdjustedHair3DStrands 감싸기 ── */
  if (typeof computeAdjustedHair3DStrands === 'function') {
    var _orig = computeAdjustedHair3DStrands;
    computeAdjustedHair3DStrands = function (srcAngleFilter, stride) { // eslint-disable-line no-global-assign
      var out = _orig.apply(this, arguments);
      if (!A.on || !Array.isArray(out) || !out.length) return out;
      try {
        var n = 0; try { n = LIFT_CSV.snaps.length ? LIFT_CSV.snaps[LIFT_CSV.snaps.length - 1].at : 0; } catch (e) {}
        if (n !== A._snapN) { A._snapN = n; A.dirty = true; A.xf = null; }   // 새 lift0 → 다시 맞춤
        var full = !srcAngleFilter && (stride == null || stride === 1);
        if (A.dirty && full) { A.dirty = false; fit(out); }
        return A.xf ? transformStrands(out, A.xf) : out;
      } catch (e) { console.warn(TAG + ' 실패 — 원래 결과 그대로', e); return out; }
    };
  } else {
    console.warn(TAG + ' computeAdjustedHair3DStrands가 없어 설치 안 함');
  }

  console.log(TAG + ' 설치 — 새 lift0 뒤 첫 전체 계산에서 뿌리 ICP로 회전·이동·배율만 맞춤 · LIFT_ALIGN.lines() / refit() / on=false');
  return A;
})();
