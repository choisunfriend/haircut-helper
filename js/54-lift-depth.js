/* 54-lift-depth.js — lift0 가닥에 다른 사진들로 깊이 주기 (2026-11-29)
 *
 * 사용자: "종이사진들을 겹쳐 구부려서 맞추고, 서로 겹치는 구간에 있는 다른 사진으로 깊이를 줘.
 *          그러면 평면으로만 되어 있던 헐의 가닥들이 깊이를 갖는 거지. 얼굴 만드는 방식처럼."
 *
 * 왜: lift0는 사진마다 가닥을 헐에 감싸 붙인 것이라 자기 사진에는 맞지만(벗어남 0~9%)
 *     다른 사진에서 보면 40~75%가 머리 밖(진단 1204 · 정면에서 옆머리가 양쪽 5cm씩 부풂).
 *     깊이(그 사진의 시선 방향)는 헐에서 어림한 값이라서.
 *
 * 하는 일 (가닥 출처 사진 A마다):
 *   ① 가닥 점을 A의 시선을 따라 앞뒤로만 옮긴다 → A 사진에서의 모양은 그대로.
 *   ② 깊이 후보마다 다른 사진들로 점수: 그 사진이 그 자리를 앞쪽에서 볼 때만(얼굴 SIDE_FACING과 같은 식)
 *        · 그 사진 머리 영역 안 +1 / 밖 −1
 *        · 가닥 접선을 그 사진에 비춘 방향 ↔ 그 사진 결(또렷함 무게)
 *      두피(getScalpEllipsoid) 안이면 벌점 · 같은 점수면 덜 움직이는 쪽.
 *   ③ 점마다 고른 이동량을 가닥 따라 믿음 무게로 부드럽게 이어 가닥 전체에 적용(결 모양 유지).
 *      다른 사진이 거의 못 보는 가닥은 그대로.
 *   진단 파일 1204로 미리 잰 값: 다른 사진 기준 머리 밖 정면 94→33% · 뒤 28→4%(넘침 넓이 · 사진 머리 넓이 대비).
 *   옆 사진끼리는 거의 그대로(옆 카메라 각도 문제로 추정 — 각도 맞추기는 아직 안 넣음).
 *
 * 자리: 13c buildHairStrandsFromPaths 끝, state.hair3D에 넣기 직전(LIFT_DEPTH.apply).
 * 끄기: LIFT_DEPTH.on=false 후 사진 다시 분석 · 상태: LIFT_DEPTH.lines().join('\n')
 */
var LIFT_DEPTH = (function () {
  'use strict';
  var W = window, TAG = '[깊이 주기]';
  var D = Object.assign({
    on: true,
    spanCm: 8.5,       // 시선 위 앞뒤로 찾는 범위(±)
    K: 33,             // 깊이 후보 수
    stride: 2,         // 점 간격(2 = 하나 건너 계산 · 사이는 이어 메움 · 1과 결과 같음(진단 1204) · 시간 절반)
    cols: 400,         // 사진 격자 가로 칸 수(마스크·결을 미리 칸으로 구움)
    wOrient: 0.5, wSkull: 3.0, wMove: 0.15,
    faceMin: 0.15, faceFull: 0.45,   // 그 사진이 그 자리를 보는 정도(0.15 미만 기권 · 0.45부터 온전히)
    smoothR: 6, minConfFrac: 0.05,
    skullK: 0.97
  }, W.LIFT_DEPTH || {});
  var S = D.stats = null;

  /* 사진 한 장 → 칸 격자(머리 안 · 결 각 · 또렷함) */
  function bakeCam(c) {
    var mi = state.hairMasks && state.hairMasks[c.angle], ori = mi && mi.orientation;
    var cols = D.cols, cell = c.iw / cols, gw = cols, gh = Math.max(1, Math.ceil(c.ih / cell));
    var M = new Uint8Array(gw * gh), A = new Float32Array(gw * gh), K = new Float32Array(gw * gh);
    var mw = mi ? (mi.maskW || mi.w) : 0, mh = mi ? (mi.maskH || mi.h) : 0, kx = mi ? mw / mi.w : 0, ky = mi ? mh / mi.h : 0;
    var canOri = !!(ori && typeof sampleOrientation === 'function');
    for (var y = 0; y < gh; y++) for (var x = 0; x < gw; x++) {
      var ix = (x + 0.5) * cell, iy = (y + 0.5) * cell, id = y * gw + x;
      if (!(c.smp.at(ix, iy) > 0)) continue;
      M[id] = 1;
      if (canOri) {
        var sm = null; try { sm = sampleOrientation(ori, ix * kx, mw, iy * ky); } catch (e) { sm = null; }
        if (sm && isFinite(sm.angle) && isFinite(sm.coherence)) { A[id] = -sm.angle; K[id] = sm.coherence; }   // 위가 +
      }
    }
    var R = c.R;
    return { angle: c.angle, R: R, cx: c.cx, s: c.s, sy: c.sy, crownY: c.crownY, cell: cell, gw: gw, gh: gh, M: M, A: A, K: K, ori: canOri,
             vx: R[6], vy: R[7], vz: R[8] };   // 카메라 쪽 방향(모델 좌표)
  }

  function apply(strands, probe, yTop, CY) {
    if (!D.on || !strands || !strands.length || !probe || !probe.cams || probe.cams.length < 2) return strands;
    var t0 = performance.now();
    var E = null; try { E = getScalpEllipsoid(); } catch (e) {}
    if (!E || !(E.a > 0)) return strands;
    var cm = 19; try { cm = modelCmPerUnit() || 19; } catch (e) {}
    var cams = probe.cams.filter(function (c) { return c && c.smp && c.iw > 0 && c.ih > 0 && c.s > 0 && c.sy > 0; }).map(bakeCam);
    var byName = {}; cams.forEach(function (c, i) { byName[c.angle] = i; });
    var K = D.K, span = D.spanCm / cm, ts = new Float32Array(K);
    for (var k = 0; k < K; k++) ts[k] = -span + 2 * span * k / (K - 1);
    var ia2 = 1 / (E.a * E.a), ib2 = 1 / (E.b * E.b), ic2 = 1 / (E.c * E.c), sk2 = D.skullK * D.skullK;
    var st = { strands: strands.length, moved: 0, skipped: 0, noSrc: 0, pts: 0, sumAbs: 0, maxAbs: 0, perView: {} };
    var sc = new Float32Array(K), us = new Float32Array(K);

    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2) continue;
      var ai = byName[s.srcAngle]; if (ai == null) { st.noSrc++; continue; }
      var A = cams[ai], n = P.length, tb = new Float32Array(n), wc = new Float32Array(n);
      for (var j = 0; j < n; j += D.stride) {
        var p = P[j], pa = P[Math.max(0, j - 1)], pb = P[Math.min(n - 1, j + 1)];
        var tx = pb.x - pa.x, ty = pb.y - pa.y, tz = pb.z - pa.z;
        var bestK = 0, best = -1e9, U = 0, sum = 0;
        for (k = 0; k < K; k++) {
          var t = ts[k], px = p.x + t * A.vx, py = p.y + t * A.vy, pz = p.z + t * A.vz, wy = py - CY;
          // 두피 법선(어느 사진이 이 자리를 보나)
          var nx = px * ia2, ny = wy * ib2, nz = pz * ic2, nl = Math.hypot(nx, ny, nz) || 1;
          var score = 0, used = 0;
          for (var ci = 0; ci < cams.length; ci++) {
            if (ci === ai) continue;
            var c = cams[ci], R = c.R;
            var face = (nx * c.vx + ny * c.vy + nz * c.vz) / nl;
            var vis = (face - D.faceMin) / (D.faceFull - D.faceMin); if (vis <= 0) continue; if (vis > 1) vis = 1;
            var lx = R[0] * px + R[1] * wy + R[2] * pz, ly = R[3] * px + R[4] * wy + R[5] * pz;
            var ix = lx / c.s + c.cx, iy = c.crownY + (yTop - (ly + CY)) / c.sy;
            var gx = (ix / c.cell) | 0, gy = (iy / c.cell) | 0, v;
            if (gx < 0 || gy < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) v = -1;
            else {
              v = 1;
              if (c.ori) {
                var id = gy * c.gw + gx, coh = c.K[id];
                var dlx = R[0] * tx + R[1] * ty + R[2] * tz, dly = R[3] * tx + R[4] * ty + R[5] * tz;
                var ex = dlx / c.s, ey = dly / c.sy;                       // 화면(위 +)
                if (coh > 0 && (ex * ex + ey * ey) > 1e-12) {
                  var cs = Math.cos(c.A[id] - Math.atan2(ey, ex));
                  v += D.wOrient * coh * (2 * cs * cs - 1);
                }
              }
            }
            score += vis * v; used += vis;
          }
          if ((px * px) * ia2 + (wy * wy) * ib2 + (pz * pz) * ic2 < sk2) score -= D.wSkull;
          score -= D.wMove * Math.abs(t) * used;                      // 같은 점수면 덜 움직이는 쪽(시험판과 같은 세기)
          sc[k] = score; us[k] = used; if (used > U) U = used; sum += score;
          if (score > best) { best = score; bestK = k; }
        }
        // 믿음 = 최고점 − 중앙값(다른 사진이 거의 못 보면 0)
        var arr = sc.slice().sort();
        tb[j] = ts[bestK]; wc[j] = U > 0.2 ? Math.max(0, best - arr[K >> 1]) : 0;
      }
      if (D.stride > 1) for (j = 0; j < n; j++) if (j % D.stride) { var j0 = j - j % D.stride, j1 = Math.min(n - 1, j0 + D.stride); if (j1 % D.stride) j1 = j0; var f = j1 > j0 ? (j - j0) / (j1 - j0) : 0; tb[j] = tb[j0] * (1 - f) + tb[j1] * f; wc[j] = wc[j0] * (1 - f) + wc[j1] * f; }
      var wsum = 0; for (j = 0; j < n; j++) wsum += wc[j];
      if (wsum < D.minConfFrac * n) { st.skipped++; continue; }
      // 가닥 따라 믿음 무게 이동평균 두 번
      var r = Math.min(D.smoothR, (n - 1) >> 1), tt = tb, w0 = new Float32Array(n);
      for (j = 0; j < n; j++) w0[j] = wc[j] + 1e-3;
      for (var pass = 0; pass < 2; pass++) {
        var nt = new Float32Array(n);
        for (j = 0; j < n; j++) { var a = 0, b = 0; for (var q = Math.max(0, j - r); q <= Math.min(n - 1, j + r); q++) { a += tt[q] * w0[q]; b += w0[q]; } nt[j] = b > 0 ? a / b : tt[j]; }
        tt = nt;
      }
      var np = new Array(n);
      for (j = 0; j < n; j++) {
        var o = P[j], d = tt[j];
        np[j] = Object.assign({}, o, { x: o.x + d * A.vx, y: o.y + d * A.vy, z: o.z + d * A.vz });
        var ad = Math.abs(d) * cm; st.sumAbs += ad; if (ad > st.maxAbs) st.maxAbs = ad; st.pts++;
      }
      s.pts = np; st.moved++;
      var pv = st.perView[s.srcAngle] || (st.perView[s.srcAngle] = { moved: 0, sum: 0, n: 0 });
      pv.moved++; for (j = 0; j < n; j++) { pv.sum += tt[j] * cm; pv.n++; }
    }
    st.ms = Math.round(performance.now() - t0);
    S = D.stats = st;
    console.log(TAG + ' 가닥 ' + st.strands + ' 중 옮김 ' + st.moved + ' · 그대로 ' + st.skipped + '(다른 사진이 거의 못 봄)' +
      ' · 점당 평균 이동 ' + (st.pts ? (st.sumAbs / st.pts).toFixed(1) : 0) + 'cm(최대 ' + st.maxAbs.toFixed(1) + ') · ' +
      Object.keys(st.perView).map(function (k) { var v = st.perView[k]; return k + ' ' + v.moved + '가닥 평균 ' + (v.sum / Math.max(1, v.n)).toFixed(1) + 'cm'; }).join(' · ') +
      ' · ' + st.ms + 'ms (− = 그 사진 카메라에서 멀어짐 · 끄기 LIFT_DEPTH.on=false)');
    return strands;
  }

  D.apply = function (strands, probe, yTop, CY) { try { return apply(strands, probe, yTop, CY); } catch (e) { console.warn(TAG + ' 실패 — lift0 그대로', e); return strands; } };
  D.lines = function () {
    var s = D.stats; if (!s) return [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 아직 안 돌았음'];
    return [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 옮김 ' + s.moved + '/' + s.strands + ' · 평균 ' + (s.pts ? (s.sumAbs / s.pts).toFixed(1) : 0) + 'cm · ' + s.ms + 'ms'];
  };
  console.log(TAG + ' 설치 — lift0 가닥을 자기 사진 시선 따라 앞뒤로만 옮겨 다른 사진들의 머리 영역·결에 맞춤 · 끄기 LIFT_DEPTH.on=false');
  return D;
})();
