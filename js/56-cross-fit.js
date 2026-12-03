/* ══════════════════════════════════════════════════════════════════
   [3D 맞춤] (2026-12-03) 3D로 올린 가닥(lift0)으로 사진마다 카메라를 맞춰 봄 — 기록만
   ─────────────────────────────────────────────────────────────────
   사용자: "평평해서 계속 문제잖아 … 앞에서 찍은 사진이라 측면사진이랑 각도가 다르니 가닥간 간격도 다를거잖아?
            그래서 확대·이동·회전을 시켜보라고 한 건데, 3D로 올린 상태에서 해야 서로 비교가 되지 않을까"
            "다시 기른 가닥은 없어도, 지금 lift0 상태가 일단 헐이 만들어진 상태잖아? 거기서 확인되잖아."
   예전(13c HULL_ALIGN): 마스크 실루엣끼리 겹침 → 둥근 덩어리라 돌려도 키워도 거의 같음(평평) → 아무 데나 멈춤.
   지금: 깊이 주기까지 끝난 3D 가닥 중 <b>다른 사진에서 온 가닥만</b> 이 사진에 비춰
         ① 결 일치(비친 가닥 방향 vs 사진 결 · 또렷함 무게 · cos2Δ)  ② 머리 영역 안 비율 을 잰다.
         자기 사진 가닥은 자기 카메라로 올렸으니 0에서 늘 맞음(순환) → 빼고, 비교용으로 따로 적음.
   사진마다 롤·피치·yaw(±12°) · 배율(×0.88~1.12) · 가로·세로(±3cm) 한 축씩 곡선 → 그다음 좌표 하강.
   믿을 만 = 최고점이 범위 안쪽 + 양옆으로 1.5%p 넘게 떨어짐(뾰족) + 0에서보다 1%p 넘게 나음.
   (12-03b) 믿을 만한 사진은 아래 applyFit이 카메라·가닥을 바꿈(눈으로 보이게). 결과 CROSS_FIT.last · 다시 보기 CROSS_FIT.lines().join("\n") · 끄기 CROSS_FIT.on=false
   ══════════════════════════════════════════════════════════════════ */
var CROSS_FIT = (function () {
  'use strict';
  var W = window, TAG = '[3D 맞춤]';
  var C = Object.assign({
    on: true,
    cols: 200,          // 사진 격자 가로 칸 수
    segStride: 3,       // 선분 건너뛰기
    strandStride: 3,    // 가닥 건너뛰기(점수는 평균이라 표본만)
    minCoh: 0.25,       // 이만큼 또렷한 결만 비교
    faceMin: 0.15,      // 그 사진을 이만큼 향한 점만
    wMask: 0.5,         // 점수 = 결 일치 + wMask × 머리 영역 안 비율
    deg: 12, k0: 0.88, k1: 1.12, cmMax: 3,
    sharpMin: 0.015, gainMin: 0.01,
    apply: !(typeof location !== 'undefined' && /[?&]crossfit=0\b/.test(location.search)),   // (12-03b) 믿을 만한 사진은 카메라를 바꾸고 그 사진 가닥을 새 카메라로 다시 올림 · 끄기 CROSS_FIT.apply=false 또는 ?crossfit=0
    maxOverRise: 0.5,   // 다시 올린 뒤 다른 사진 머리 영역 밖 %가 이만큼(%p) 넘게 늘면 되돌림
    last: null
  }, W.CROSS_FIT || {});

  function bake(c) {
    var mi = state.hairMasks && state.hairMasks[c.angle], ori = mi && mi.orientation;
    var gw = C.cols, cell = c.iw / gw, gh = Math.max(1, Math.ceil(c.ih / cell));
    var M = new Uint8Array(gw * gh), A = new Float32Array(gw * gh), K = new Float32Array(gw * gh);
    var mw = mi ? (mi.maskW || mi.w) : 0, kx = mi ? mw / mi.w : 0, ky = mi ? (mi.maskH || mi.h) / mi.h : 0;
    var canOri = !!(ori && typeof sampleOrientation === 'function');
    for (var y = 0; y < gh; y++) for (var x = 0; x < gw; x++) {
      var ix = (x + 0.5) * cell, iy = (y + 0.5) * cell, id = y * gw + x;
      if (!(c.smp.at(ix, iy) > 0)) continue;
      M[id] = 1;
      if (canOri) { var sm = null; try { sm = sampleOrientation(ori, ix * kx, mw, iy * ky); } catch (e) {}
        if (sm && isFinite(sm.angle) && isFinite(sm.coherence)) { A[id] = -sm.angle; K[id] = sm.coherence; } }   // 위가 +
    }
    return { angle: c.angle, R0: c.R.slice(), cx: c.cx, s: c.s, sy: c.sy, crownY: c.crownY, iw: c.iw, ih: c.ih, cell: cell, gw: gw, gh: gh, M: M, A: A, K: K, ori: canOri };
  }
  // 13c HULL_ALIGN과 같은 회전(카메라 R에 더함)
  function rot(R, ax, deg) {
    var t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), q = R.slice(), r, j, a, b;
    if (ax === 'roll') for (j = 0; j < 3; j++) { q[j] = c * R[j] - s * R[3 + j]; q[3 + j] = s * R[j] + c * R[3 + j]; }
    if (ax === 'pitch') for (r = 0; r < 3; r++) { a = R[3 * r + 1]; b = R[3 * r + 2]; q[3 * r + 1] = a * c + b * s; q[3 * r + 2] = -a * s + b * c; }
    if (ax === 'yaw') for (r = 0; r < 3; r++) { a = R[3 * r]; b = R[3 * r + 2]; q[3 * r] = a * c - b * s; q[3 * r + 2] = a * s + b * c; }
    return q;
  }
  function camR(b, p) { return rot(rot(rot(b.R0, 'yaw', p.yaw), 'pitch', p.pitch), 'roll', p.roll); }

  /* 선분 묶음: 사진별로 [x,y−CY,z, dx,dy,dz, |p|] */
  function segsOf(strands, CY, pick) {
    var a = [];
    for (var si = 0; si < strands.length; si += C.strandStride) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2 || s.mirrored || !pick(s.srcAngle)) continue;
      for (var j = 0; j + 1 < P.length; j += C.segStride) {
        var p = P[j], q = P[j + 1], y = p.y - CY;
        a.push(p.x, y, p.z, q.x - p.x, q.y - p.y, q.z - p.z, Math.sqrt(p.x * p.x + y * y + p.z * p.z) || 1);
      }
    }
    return new Float32Array(a);
  }

  function score(b, S, p, yTop, CY, cm) {
    var R = camR(b, p), s = b.s * p.k, sy = b.sy * p.k, cx = b.cx + p.dx / (b.s * cm), cY = b.crownY + p.dy / (b.sy * cm);
    var n = S.length / 7, ag = 0, w = 0, inside = 0, tot = 0;
    for (var i = 0; i < n; i++) {
      var j = 7 * i, x = S[j], y = S[j + 1], z = S[j + 2];
      if ((R[6] * x + R[7] * y + R[8] * z) / S[j + 6] < C.faceMin) continue;
      tot++;
      var u = (R[0] * x + R[1] * y + R[2] * z) / s + cx, v = cY + (yTop - (R[3] * x + R[4] * y + R[5] * z + CY)) / sy;
      var gx = Math.floor(u / b.cell), gy = Math.floor(v / b.cell);
      if (gx < 0 || gy < 0 || gx >= b.gw || gy >= b.gh) continue;
      var g = gy * b.gw + gx; if (!b.M[g]) continue; inside++;
      var kk = b.K[g]; if (kk < C.minCoh) continue;
      var du = (R[0] * S[j + 3] + R[1] * S[j + 4] + R[2] * S[j + 5]) / s, dv = (R[3] * S[j + 3] + R[4] * S[j + 4] + R[5] * S[j + 5]) / sy;
      var L = Math.sqrt(du * du + dv * dv); if (L < 1e-6) continue;
      var wt = kk * L; ag += wt * Math.cos(2 * (Math.atan2(dv, du) - b.A[g])); w += wt;
    }
    var gr = w ? ag / w : 0, mk = tot ? inside / tot : 0;
    return { v: gr + C.wMask * mk, g: gr, m: mk, n: tot };
  }

  var AXES = [
    { key: 'roll', name: '롤', vals: function () { return [-12, -8, -5, -3, -1.5, 0, 1.5, 3, 5, 8, 12]; }, unit: '°', lo: function () { return -C.deg; }, hi: function () { return C.deg; }, st: 1.5 },
    { key: 'pitch', name: '피치', vals: function () { return [-12, -8, -5, -3, -1.5, 0, 1.5, 3, 5, 8, 12]; }, unit: '°', lo: function () { return -C.deg; }, hi: function () { return C.deg; }, st: 1.5 },
    { key: 'yaw', name: 'yaw', vals: function () { return [-12, -8, -5, -3, -1.5, 0, 1.5, 3, 5, 8, 12]; }, unit: '°', lo: function () { return -C.deg; }, hi: function () { return C.deg; }, st: 1.5 },
    { key: 'k', name: '배율', vals: function () { return [0.88, 0.92, 0.96, 0.98, 1, 1.02, 1.04, 1.08, 1.12]; }, unit: '×', lo: function () { return C.k0; }, hi: function () { return C.k1; }, st: 0.02 },
    { key: 'dx', name: '가로', vals: function () { return [-3, -2, -1, -0.5, 0, 0.5, 1, 2, 3]; }, unit: 'cm', lo: function () { return -C.cmMax; }, hi: function () { return C.cmMax; }, st: 0.5 },
    { key: 'dy', name: '세로', vals: function () { return [-3, -2, -1, -0.5, 0, 0.5, 1, 2, 3]; }, unit: 'cm', lo: function () { return -C.cmMax; }, hi: function () { return C.cmMax; }, st: 0.5 }
  ];
  function zero() { return { roll: 0, pitch: 0, yaw: 0, k: 1, dx: 0, dy: 0 }; }

  function run(strands, probe, yTop, CY) {
    C.last = null;
    if (!C.on || !strands || !strands.length || !probe || !probe.cams) return null;
    var t0 = performance.now(), cm = 19; try { cm = modelCmPerUnit() || 19; } catch (e) {}
    var cams = probe.cams.filter(function (c) { return c && c.smp && c.R && c.iw > 0 && c.s > 0 && c.sy > 0; }).map(bake).filter(function (b) { return b.ori; });
    if (cams.length < 2) { console.log(TAG + ' 결 읽은 사진이 2장 미만 — 안 돎'); return null; }
    var rows = [], res = {};
    cams.forEach(function (b) {
      var other = segsOf(strands, CY, function (a) { return a && a !== b.angle; });
      var self = segsOf(strands, CY, function (a) { return a === b.angle; });
      if (other.length < 7 * 200) { rows.push('  ' + b.angle + ': 다른 사진 가닥이 이 사진을 거의 안 향함 — 건너뜀'); return; }
      var s0 = score(b, other, zero(), yTop, CY, cm), sSelf = self.length ? score(b, self, zero(), yTop, CY, cm) : null;
      // 축마다 곡선(나머지는 0)
      var curves = AXES.map(function (ax) {
        var pts = ax.vals().map(function (v) { var p = zero(); p[ax.key] = v; return [v, score(b, other, p, yTop, CY, cm).v]; });
        var best = pts.reduce(function (a, q) { return q[1] > a[1] ? q : a; }), bi = pts.indexOf(best);
        var left = Math.min.apply(null, pts.slice(0, bi + 1).map(function (q) { return q[1]; })), right = Math.min.apply(null, pts.slice(bi).map(function (q) { return q[1]; }));
        var drop = Math.min(best[1] - left, best[1] - right), edge = bi === 0 || bi === pts.length - 1;
        return { ax: ax, pts: pts, best: best[0], drop: drop, edge: edge, sharp: !edge && drop >= C.sharpMin };
      });
      // 좌표 하강(모든 축 같이 · 3회차)
      var p = zero(), cur = s0.v;
      for (var rnd = 0; rnd < 2; rnd++) AXES.forEach(function (ax) {
        var st = rnd ? ax.st / 2 : ax.st, c0 = p[ax.key], bv = c0;
        [-2, -1, 1, 2].forEach(function (m) {
          var v = c0 + m * st; if (v < ax.lo() - 1e-9 || v > ax.hi() + 1e-9) return;
          p[ax.key] = v; var sc = score(b, other, p, yTop, CY, cm).v; if (sc > cur + 1e-4) { cur = sc; bv = v; }
        });
        p[ax.key] = bv;
      });
      var s1 = score(b, other, p, yTop, CY, cm);
      var edgeKeys = AXES.filter(function (ax) { return Math.abs(p[ax.key] - ax.lo()) < 1e-6 || Math.abs(p[ax.key] - ax.hi()) < 1e-6; }).map(function (ax) { return ax.name; });
      var sharpAll = curves.every(function (q) { return q.sharp; }), gain = s1.v - s0.v;
      var sure = sharpAll && !edgeKeys.length && gain >= C.gainMin;
      res[b.angle] = { p: p, before: s0, after: s1, self: sSelf, curves: curves.map(function (q) { return { key: q.ax.key, best: q.best, drop: q.drop, edge: q.edge, sharp: q.sharp }; }), sure: sure, edge: edgeKeys };
      var f = function (v) { return (v * 100).toFixed(1); }, sg = function (v, d) { return (v > 0 ? '+' : '') + v.toFixed(d == null ? 1 : d); };
      rows.push('  ' + b.angle + ': 다른 사진 가닥 결 일치 ' + f(s0.g) + '% · 머리 안 ' + f(s0.m) + '%' + (sSelf ? ' (참고: 자기 가닥 결 ' + f(sSelf.g) + '% — 자기 카메라로 올려 늘 0에서 맞음)' : '')
        + '\n    축별 곡선(최고 자리 · 양옆으로 떨어진 폭) ' + curves.map(function (q) { return q.ax.name + ' ' + (q.ax.key === 'k' ? '×' + q.best.toFixed(2) : sg(q.best) + q.ax.unit) + '/' + f(q.drop) + '%p' + (q.edge ? '⚠끝' : q.sharp ? '' : '(평평)'); }).join(' · ')
        + '\n    같이 풀면 롤 ' + sg(p.roll) + '° 피치 ' + sg(p.pitch) + '° yaw ' + sg(p.yaw) + '° ×' + p.k.toFixed(2) + ' 가로 ' + sg(p.dx) + ' 세로 ' + sg(p.dy) + 'cm → 결 ' + f(s1.g) + '% · 머리 안 ' + f(s1.m) + '% (점수 +' + f(gain) + '%p)'
        + (sure ? ' → <b>믿을 만</b>' : edgeKeys.length ? ' → ⚠ 범위 끝(' + edgeKeys.join('·') + ')' : !sharpAll ? ' → 평평한 축 있음(' + curves.filter(function (q) { return !q.sharp; }).map(function (q) { return q.ax.name; }).join('·') + ')' : ' → 나아짐 작음'));
      if (b.angle === 'front') rows.push('    ※ 정면은 기준이라 값이 나와도 안 씀 — 정면이 0에서 뾰족하면 이 점수가 각도를 가린다는 뜻');
    });
    C.last = { by: res, cams: cams, ms: Math.round(performance.now() - t0) };
    C._lines = [TAG + ' 재기(' + C.last.ms + 'ms · 믿을 만하면 아래 [3D 맞춤·적용]이 넣음) — 깊이 주기까지 끝난 3D 가닥(lift0)에서 <b>다른 사진 가닥</b>을 이 사진에 비춰 결·머리 영역이 맞는 카메라를 찾음(롤·피치·yaw ±' + C.deg + '° · ×' + C.k0 + '~' + C.k1 + ' · ±' + C.cmMax + 'cm)']
      .concat(rows, ['  읽는 법 — 축별 곡선에서 떨어진 폭이 ' + (C.sharpMin * 100) + '%p 넘으면 뾰족(사진이 그 값을 정함), 안 넘으면 평평(못 정함). 마스크 겹침(HULL_ALIGN)이 평평했던 것과 비교해 보기. 카메라는 안 바꿈 · 끄기 CROSS_FIT.on=false']);
    console.log(C._lines.join('\n'));
    return C.last;
  }

  /* ── (2026-12-03b) 적용 — 사용자: "기록만이 아니라 눈으로도 판별이 되어야돼"
     믿을 만한 사진(정면 제외)마다: 그 사진 가닥의 점을 <b>같은 픽셀 · 같은 깊이</b>로 두고 새 카메라로 다시 올림
       (옛 카메라로 픽셀(u,v)·깊이 q2 → 새 카메라 R'·배율·이동으로 같은 (u,v)·q2×배율 → 모델 점)
     = 그 사진을 새 카메라로 처음부터 올린 것과 같은 자리(깊이 주기가 정한 깊이는 그대로 옮김).
     viewCal(되쏘기·원본 대조·다시 기르기)도 새 카메라로 → 3D·대조 화면이 같이 바뀜.
     검증: 그 사진 가닥이 <b>다른 사진</b> 머리 영역 밖에 떨어지는 %가 maxOverRise 넘게 늘면 되돌림. */
  function wrapPi(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function decompose(R, near) {
    var sy = Math.max(-1, Math.min(1, -R[6])), y1 = Math.asin(sy), cand = [y1, Math.PI - y1], best = null;
    cand.forEach(function (y) {
      var cy = Math.cos(y); if (Math.abs(cy) < 1e-6) return;
      var p = Math.atan2(R[7] / cy, R[8] / cy), r = Math.atan2(R[3] / cy, R[0] / cy);
      var d = Math.abs(wrapPi(y - near.yaw)) + Math.abs(wrapPi(p - near.pitch)) + Math.abs(wrapPi(r - near.roll));
      if (!best || d < best.d) best = { d: d, yaw: near.yaw + wrapPi(y - near.yaw), pitch: near.pitch + wrapPi(p - near.pitch), roll: near.roll + wrapPi(r - near.roll) };
    });
    return best || near;
  }
  function overOut(strands, angle, cams, yTop, CY) {   // 이 사진 가닥이 다른 사진(그쪽을 향한 점) 머리 영역 밖 %
    var out = 0, tot = 0;
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si]; if (!s || s.srcAngle !== angle || !s.pts) continue;
      for (var j = 0; j < s.pts.length; j += 2) {
        var P = s.pts[j], x = P.x, y = P.y - CY, z = P.z, L = Math.sqrt(x * x + y * y + z * z) || 1;
        for (var ci = 0; ci < cams.length; ci++) {
          var c = cams[ci]; if (c.angle === angle) continue; var R = c.R0;
          if ((R[6] * x + R[7] * y + R[8] * z) / L < C.faceMin) continue;
          var u = (R[0] * x + R[1] * y + R[2] * z) / c.s + c.cx, v = c.crownY + (yTop - (R[3] * x + R[4] * y + R[5] * z + CY)) / c.sy;
          var gx = Math.floor(u / c.cell), gy = Math.floor(v / c.cell); tot++;
          if (gx < 0 || gy < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) out++;
        }
      }
    }
    return tot ? 100 * out / tot : 0;
  }
  function applyFit(strands, probe, yTop, CY, viewCal) {
    var L = C.last; if (!C.apply || !L || !L.by || !L.cams) return null;
    var cm = 19; try { cm = modelCmPerUnit() || 19; } catch (e) {}
    var rows = [], done = [];
    L.cams.forEach(function (b) {
      var r = L.by[b.angle]; if (b.angle === 'front' || !r || !r.sure) return;
      var p = r.p, R0 = b.R0, R1 = camR(b, p), s0 = b.s, sy0 = b.sy, s1 = b.s * p.k, sy1 = b.sy * p.k;
      var cx1 = b.cx + p.dx / (b.s * cm), cy1 = b.crownY + p.dy / (b.sy * cm);
      var before = overOut(strands, b.angle, L.cams, yTop, CY), saved = [], nS = 0, nP = 0;
      for (var si = 0; si < strands.length; si++) {
        var s = strands[si]; if (!s || s.srcAngle !== b.angle || s.mirrored || !s.pts) continue;
        saved.push([s, s.pts.map(function (P) { return { x: P.x, y: P.y, z: P.z }; })]); nS++;
        for (var j = 0; j < s.pts.length; j++) {
          var P = s.pts[j], x = P.x, y = P.y - CY, z = P.z;
          var q0 = R0[0] * x + R0[1] * y + R0[2] * z, q1 = R0[3] * x + R0[4] * y + R0[5] * z, q2 = R0[6] * x + R0[7] * y + R0[8] * z;
          var u = q0 / s0 + b.cx, v = b.crownY + (yTop - (q1 + CY)) / sy0;               // 옛 카메라의 픽셀
          var n0 = (u - cx1) * s1, n1 = yTop - CY - (v - cy1) * sy1, n2 = q2 * p.k;        // 새 카메라에서 같은 픽셀 · 같은 깊이
          P.x = R1[0] * n0 + R1[3] * n1 + R1[6] * n2; P.y = R1[1] * n0 + R1[4] * n1 + R1[7] * n2 + CY; P.z = R1[2] * n0 + R1[5] * n1 + R1[8] * n2; nP++;
        }
      }
      var after = overOut(strands, b.angle, L.cams, yTop, CY), sg = function (v) { return (v > 0 ? '+' : '') + v.toFixed(1); };
      var head = '  ' + b.angle + ': 롤 ' + sg(p.roll) + '° 피치 ' + sg(p.pitch) + '° yaw ' + sg(p.yaw) + '° ×' + p.k.toFixed(2) + ' 가로 ' + sg(p.dx) + ' 세로 ' + sg(p.dy) + 'cm · 가닥 ' + nS + ' · 다른 사진 머리 영역 밖 ' + before.toFixed(1) + '% → ' + after.toFixed(1) + '%';
      if (after > before + C.maxOverRise) {
        saved.forEach(function (q) { q[0].pts.forEach(function (P, k) { P.x = q[1][k].x; P.y = q[1][k].y; P.z = q[1][k].z; }); });
        rows.push(head + ' → ⚠ 늘어서 <b>되돌림</b>'); return;
      }
      if (viewCal && viewCal[b.angle]) {
        var vc = viewCal[b.angle], e = decompose(R1, { yaw: vc.yaw, pitch: vc.pitch, roll: vc.roll });
        Object.assign(vc, { cx: cx1, crownY: cy1, s: s1, sy: sy1, yaw: e.yaw, pitch: e.pitch, roll: e.roll, crossFit: p });
      }
      var pc = probe.cams.find(function (c) { return c.angle === b.angle; });
      if (pc) Object.assign(pc, { R: R1, cx: cx1, crownY: cy1, s: s1, sy: sy1 });
      done.push(b.angle); rows.push(head + ' → <b>넣음</b>(카메라·viewCal 바꿈 · 점 ' + nP + ')');
    });
    if (!rows.length) rows.push('  믿을 만한 옆·뒤 사진 없음 — 모양 그대로(곡선이 평평하거나 범위 끝 · 위 [3D 맞춤] 줄 참고)');
    var msg = '[3D 맞춤·적용] ' + (done.length ? '<b>' + done.join('·') + ' 카메라 바꿈</b>' : '바꾼 사진 없음') + ' — 같은 픽셀·같은 깊이로 그 사진 가닥을 새 카메라로 다시 올림\n' + rows.join('\n')
      + '\n  눈으로 비교: 주소에 ?crossfit=0 붙여 같은 사진으로 한 번 더(예전 카메라) · [원본 대조] 수치도 같이 비교 · 끄기 CROSS_FIT.apply=false';
    console.log(msg); C._lines = (C._lines || []).concat(msg.split('\n')); C.applied = done;
    return done;
  }
  C.applyFit = applyFit;
  C.run = run;
  C.lines = function () { return C._lines || [TAG + ' 아직 안 돌았음']; };
  console.log(TAG + ' 설치 — lift0 3D 가닥(다른 사진 것)으로 사진마다 롤·피치·yaw·배율·이동 곡선 기록(기록만) · 끄기 CROSS_FIT.on=false');
  return C;
})();
