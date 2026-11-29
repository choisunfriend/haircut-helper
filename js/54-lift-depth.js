/* 54-lift-depth.js — lift0 가닥에 다른 사진들로 깊이 주기 (2026-11-29 · b: 실루엣 yaw 맞춤 → 같은 가닥 찾기)
 *
 * 사용자: "종이사진들을 겹쳐 구부려서 맞추고, 서로 겹치는 구간에 있는 다른 사진으로 깊이를 줘.
 *          그러면 평면으로만 되어 있던 헐의 가닥들이 깊이를 갖는 거지. 얼굴 만드는 방식처럼."
 *   (b) 사용자: "일단 사진을 실루엣으로 yaw맞춤으로 어느 정도 맞추고 같은 가닥찾기로 가서 정확도를 높이는 방향으로"
 *
 * 왜: lift0는 사진마다 가닥을 헐에 감싸 붙인 것이라 자기 사진에는 맞지만 다른 사진에서 보면 머리 밖으로 나감.
 *     깊이 찾기는 "다른 사진의 카메라가 맞다"는 전제 위에 서는데, 옆·뒤 각도가 틀린 세트가 있음
 *     (진단 1304·1307: 이음새 각도 검증 오차 right −22.8° · back은 실측 아님 live 176°).
 *
 * 하는 일
 *   ① 실루엣 yaw 맞춤 — 정면은 고정. 다른 사진(viewCal이 있는 뷰)마다 yaw를 ±yawSpan 안에서 바꿔 보며
 *      <b>다른 사진에서 온 가닥</b>을 그 사진에 비춤: 머리 영역 안 비율(P) + 머리 영역을 덮은 비율(R).
 *      실루엣 = 머리 전체를 비춘 그림자라 보이는 쪽·안 보이는 쪽 가리지 않고 모든 점이 안에 있어야 함.
 *      점수가 yawMinGain 넘게 나아지면 그 yaw를 씀 → 그 사진 가닥은 R'^T·R로 같이 돌려(자기 사진에는 그대로 맞음)
 *      viewCal[뷰].yaw도 고침(사진 대조·되쏘기가 같은 카메라를 씀).
 *   ② 같은 가닥 찾기 — 가닥 점을 자기 사진 A의 시선 따라 앞뒤로만 옮기며(깊이 후보 K개) 다른 사진 B마다 점수:
 *        · B 머리 영역 안 +1 / 밖 −1 (그 사진이 그 자리를 앞쪽에서 볼 때만 · 얼굴 SIDE_FACING과 같은 식)
 *        · B 결(방향만, 축 대칭)과 맞음 — 예전 그대로
 *        · <b>B 사진에서 올린 가닥</b>(B 사진 위에서는 정확한 자리)이 그 픽셀 근처를 <b>같은 방향(뿌리→끝)</b>으로 지나가면
 *          거리·방향 맞음만큼 더함 = "같은 가닥" 표. 결 지도는 방향의 앞뒤를 모르지만 가닥은 뿌리→끝을 알아서 더 또렷함.
 *      두피 안 벌점 · 덜 움직이는 쪽 · 최고 후보 양옆으로 포물선 보간(후보 간격보다 촘촘하게).
 *   ③ 점마다 고른 이동량을 가닥 따라 믿음 무게로 부드럽게 이어 가닥 전체에 적용(결 모양 유지).
 *
 * 자리: 13c buildHairStrandsFromPaths 끝, state.hair3D에 넣기 직전(LIFT_DEPTH.apply(strands, occProbe, yTop, CY, viewCal)).
 * (c · 11-29) 사용자: "yaw값은 일단 빼고 4,5번 강화해서" · "광택 띠는 각도 따라 달라 빼고, 가르마·컬덩어리는 촬영 동안 고정"
 *   ① 기본 꺼짐 — 실측 PnP 42°를 71.7°로(상한 30°에 닿음) 틀면서 점수는 거의 안 올랐음(P 29→33% · R 99→99%).
 *   ④ 가르마·가마: 뿌리 가까이(FR≤0.3)에서 가닥 방향이 양쪽으로 벌어지는 칸. A에서 가르마인 점은 B에서도 가르마여야.
 *   ⑤ 컬 덩어리: 17b 타래 조각 지도. A에서 조각 위인 점은 B에서도 조각 위 + 폭(cm)이 비슷해야. 광택 띠는 안 씀.
 *   같은 가닥 표(②)는 이 두 자리에서만(strandAll=false). 나머지 점은 머리 영역·결만.
 *   최고 깊이가 1.2cm 넘게 떨어진 차선보다 marginMin 넘게 낫지 않으면 안 옮김 · 이동 상한 5cm.
 *   기준선 줄: 독특한 점의 특징 일치를 안 옮김 / 아무 깊이 / 고른 깊이로 비교.
 * 끄기: LIFT_DEPTH.on=false · yaw 맞춤만 끄기 LIFT_DEPTH.yawFit=false · 같은 가닥 표만 끄기 LIFT_DEPTH.wStrand=0
 * 상태: LIFT_DEPTH.lines().join('\n') (진단 패널에도 나옴)
 */
var LIFT_DEPTH = (function () {
  'use strict';
  var W = window, TAG = '[깊이 주기]';
  var D = Object.assign({
    on: true,
    spanCm: 8.5,       // 시선 위 앞뒤로 찾는 범위(±)
    K: 33,             // 깊이 후보 수
    stride: 2,         // 점 간격(2 = 하나 건너 계산 · 사이는 이어 메움)
    cols: 400,         // 사진 격자 가로 칸 수(마스크·결·가닥을 미리 칸으로 구움)
    wOrient: 0.5, wSkull: 3.0, wMove: 0.15,
    faceMin: 0.15, faceFull: 0.45,   // 그 사진이 그 자리를 보는 정도(0.15 미만 기권 · 0.45부터 온전히)
    smoothR: 6, minConfFrac: 0.05,
    skullK: 0.97,
    /* ① 실루엣 yaw 맞춤 */
    yawFit: false, yawSpan: 30, yawStep: 2, yawFine: 0.5, yawMinGain: 0.006, yawPrior: 0.0006,   // 점수/도
    yawSampleS: 3, yawSampleP: 3, recallCols: 50, wRecall: 0.5,
    /* ② 같은 가닥 */
    wStrand: 0.8, strandSigmaCells: 1.5,
    strandAll: false,  // (11-29c) false = 아무 가닥이나 짝짓지 않고 가르마·컬 덩어리 자리에서만 같은 가닥 표
    /* ④ 공통 지점 — 가르마·가마(뿌리 가까이에서 결이 양쪽으로 갈라지는 선) */
    wPart: 1.2, partR: 5, partMin: 0.35, partRootFr: 0.3,
    /* ⑤ 독특한 자리 — 컬 덩어리(타래 조각: 밝은 겉면 · 촬영 동안 고정) */
    wClump: 0.8, clumpMinN: 15, clumpWidthTol: 0.5, clumpMissPen: 0.4,
    /* 애매하면 안 옮김 — 최고 깊이가 떨어진 차선보다 이만큼 나아야(점수) · 차선은 sepCm 넘게 떨어진 후보 */
    marginMin: 0.25, sepCm: 1.2,
    maxMoveCm: 5      // 가닥 점 이동 상한
  }, W.LIFT_DEPTH || {});
  D.stats = null;

  /* 사진 한 장 → 칸 격자(머리 안 · 결 각 · 또렷함) */
  function bakeCam(c) {
    var mi = state.hairMasks && state.hairMasks[c.angle], ori = mi && mi.orientation;
    var cols = D.cols, cell = c.iw / cols, gw = cols, gh = Math.max(1, Math.ceil(c.ih / cell));
    var M = new Uint8Array(gw * gh), A = new Float32Array(gw * gh), K = new Float32Array(gw * gh);
    var mw = mi ? (mi.maskW || mi.w) : 0, kx = mi ? mw / mi.w : 0, ky = mi ? (mi.maskH || mi.h) / mi.h : 0;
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
    var o = { angle: c.angle, R: c.R.slice(), cx: c.cx, s: c.s, sy: c.sy, crownY: c.crownY, cell: cell, gw: gw, gh: gh, M: M, A: A, K: K, ori: canOri, iw: c.iw, ih: c.ih };
    setR(o, o.R);
    return o;
  }
  function setR(o, R) { o.R = R; o.vx = R[6]; o.vy = R[7]; o.vz = R[8]; }   // 카메라 쪽 방향(모델 좌표)

  /* 모델 점 → 그 사진 픽셀 (13b makeHairOccupancyProbe와 같은 식) */
  function proj(c, R, px, wy, pz, yTop, CY, out) {
    var lx = R[0] * px + R[1] * wy + R[2] * pz, ly = R[3] * px + R[4] * wy + R[5] * pz;
    out[0] = lx / c.s + c.cx; out[1] = c.crownY + (yTop - (ly + CY)) / c.sy;
  }

  /* ── ① 실루엣 yaw 맞춤 ─────────────────────────────────────────────── */
  function silScore(c, R, pts, yTop, CY, tmp, hitC, rc) {
    var n = pts.length / 3, inside = 0, i, q = [0, 0];
    hitC.fill(0);
    var cw = rc.cw, ch = rc.ch, cc = rc.cell;
    for (i = 0; i < n; i++) {
      proj(c, R, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], yTop, CY, q);
      var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0;
      if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) continue;
      inside++;
      var hx = (q[0] / cc) | 0, hy = (q[1] / cc) | 0; if (hx < cw && hy < ch) hitC[hy * cw + hx] = 1;
    }
    var hit = 0; for (i = 0; i < rc.mask.length; i++) if (rc.mask[i] && hitC[i]) hit++;
    var P = n ? inside / n : 0, Rr = rc.tot ? hit / rc.tot : 0;
    return { P: P, R: Rr, sc: P + D.wRecall * Rr };
  }
  function coarseMask(c) {
    var cw = D.recallCols, cell = c.iw / cw, ch = Math.max(1, Math.ceil(c.ih / cell)), mask = new Uint8Array(cw * ch), tot = 0;
    for (var y = 0; y < c.gh; y++) for (var x = 0; x < c.gw; x++) if (c.M[y * c.gw + x]) {
      var hx = (((x + 0.5) * c.cell) / cell) | 0, hy = (((y + 0.5) * c.cell) / cell) | 0;
      if (hx < cw && hy < ch && !mask[hy * cw + hx]) { mask[hy * cw + hx] = 1; tot++; }
    }
    return { cw: cw, ch: ch, cell: cell, mask: mask, tot: tot };
  }
  function samplePts(strands, notAngle, CY) {
    var a = [];
    for (var si = 0; si < strands.length; si += D.yawSampleS) {
      var s = strands[si], P = s && s.pts; if (!P || s.srcAngle === notAngle) continue;
      for (var j = 0; j < P.length; j += D.yawSampleP) a.push(P[j].x, P[j].y - CY, P[j].z);
    }
    return new Float32Array(a);
  }
  function fitYaws(strands, cams, viewCal, yTop, CY, st, probeCams) {
    st.yaw = [];
    if (!D.yawFit || !viewCal || typeof composeRotationZYX !== 'function') return;
    var k = Math.PI / 180;
    var order = cams.filter(function (c) { return c.angle !== 'front' && viewCal[c.angle]; });
    order.sort(function (a, b) { return (a.angle === 'back') - (b.angle === 'back'); });   // 뒤(실측 없음)는 마지막
    order.forEach(function (c) {
      var vc = viewCal[c.angle], pts = samplePts(strands, c.angle, CY);
      if (pts.length < 300) { st.yaw.push({ v: c.angle, why: '다른 사진 가닥 부족' }); return; }
      var rc = coarseMask(c), hitC = new Uint8Array(rc.cw * rc.ch);
      function at(dDeg) {
        var R = composeRotationZYX(vc.yaw + dDeg * k, vc.pitch, vc.roll), r = silScore(c, R, pts, yTop, CY, null, hitC, rc);
        r.sc -= D.yawPrior * Math.abs(dDeg); r.R3 = R; r.d = dDeg; return r;
      }
      var base = at(0), best = base, d;
      for (d = -D.yawSpan; d <= D.yawSpan + 1e-9; d += D.yawStep) { var r = at(d); if (r.sc > best.sc) best = r; }
      var c0 = best.d;
      for (d = c0 - D.yawStep; d <= c0 + D.yawStep + 1e-9; d += D.yawFine) { var r2 = at(d); if (r2.sc > best.sc) best = r2; }
      var rec = { v: c.angle, from: +(vc.yaw / k).toFixed(1), d: +best.d.toFixed(1), P0: +base.P.toFixed(3), P1: +best.P.toFixed(3), R0: +base.R.toFixed(3), R1: +best.R.toFixed(3), gain: +(best.sc - base.sc).toFixed(4), used: false };
      if (best.d !== 0 && best.sc - base.sc > D.yawMinGain) {
        var R0 = composeRotationZYX(vc.yaw, vc.pitch, vc.roll), R1 = best.R3;
        /* 그 사진 가닥: p' = R1^T · R0 · p (자기 사진에는 그대로 맞음) */
        var Mx = new Array(9), i, j, q;
        for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) { var sum = 0; for (q = 0; q < 3; q++) sum += R1[q * 3 + i] * R0[q * 3 + j]; Mx[i * 3 + j] = sum; }
        var nS = 0;
        for (var si = 0; si < strands.length; si++) {
          var s = strands[si]; if (!s || !s.pts || s.srcAngle !== c.angle) continue;
          s.pts = s.pts.map(function (o) {
            var x = o.x, y = o.y - CY, z = o.z;
            return Object.assign({}, o, { x: Mx[0] * x + Mx[1] * y + Mx[2] * z, y: Mx[3] * x + Mx[4] * y + Mx[5] * z + CY, z: Mx[6] * x + Mx[7] * y + Mx[8] * z });
          });
          nS++;
        }
        vc.yaw += best.d * k;
        setR(c, R1);
        (probeCams || []).forEach(function (pc) { if (pc && pc.angle === c.angle) pc.R = R1.slice(); });   // 뒤에 쓰는 점유 프로브도 같은 카메라
        rec.used = true; rec.strands = nS;
      }
      st.yaw.push(rec);
    });
  }

  /* ── ② 같은 가닥 격자: 사진 B에서 올린 가닥을 B 사진 칸에 굽기(칸마다 가운데에 가장 가까운 점 · 뿌리→끝 방향) ── */
  function bakeStrands(c, strands, yTop, CY) {
    var N = c.gw * c.gh, PX = new Float32Array(N), PY = new Float32Array(N), TX = new Float32Array(N), TY = new Float32Array(N), DD = new Float32Array(N).fill(1e9), HAS = new Uint8Array(N), FR = new Float32Array(N), q = [0, 0], cnt = 0;
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2 || s.srcAngle !== c.angle) continue;
      for (var j = 0; j < P.length; j++) {
        var p = P[j], pa = P[Math.max(0, j - 1)], pb = P[Math.min(P.length - 1, j + 1)];
        proj(c, c.R, p.x, p.y - CY, p.z, yTop, CY, q);
        var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0; if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh) continue;
        var id = gy * c.gw + gx, dx = q[0] - (gx + 0.5) * c.cell, dy = q[1] - (gy + 0.5) * c.cell, dd = dx * dx + dy * dy;
        if (dd >= DD[id]) continue;
        var R = c.R, tx = pb.x - pa.x, ty = pb.y - pa.y, tz = pb.z - pa.z;
        var ex = (R[0] * tx + R[1] * ty + R[2] * tz) / c.s, ey = (R[3] * tx + R[4] * ty + R[5] * tz) / c.sy, el = Math.hypot(ex, ey);
        if (!(el > 1e-9)) continue;
        if (!HAS[id]) cnt++;
        DD[id] = dd; PX[id] = q[0]; PY[id] = q[1]; TX[id] = ex / el; TY[id] = ey / el; HAS[id] = 1; FR[id] = j / (P.length - 1);
      }
    }
    c.st = { PX: PX, PY: PY, TX: TX, TY: TY, HAS: HAS, FR: FR, n: cnt };
    bakePart(c);
  }

  /* ── ④ 가르마·가마 지도: 뿌리 가까운 칸에서 가닥 방향(뿌리→끝)이 양쪽으로 벌어지는 정도(발산) ──
     사진 위 +y 관례: div = ∂TX/∂x + ∂TY/∂(위). 끝이 벌어지는 자리(끝 갈라짐)는 FR(뿌리→끝 비율)로 뺌. */
  function bakePart(c) {
    var S = c.st, gw = c.gw, gh = c.gh, r = D.partR, PT = new Float32Array(gw * gh), n = 0;
    /* 가르마 가운데는 가닥이 없는 틈이라 칸 자체는 비어 있음 — 양쪽으로 1..r칸 안에서 제일 가까운 뿌리 가까운 가닥을 찾음 */
    function near(id, step, k0) { for (var k = 1; k <= r; k++) { var q = id + step * k; if (q >= 0 && q < gw * gh && S.HAS[q] && S.FR[q] <= D.partRootFr) return q; } return -1; }
    for (var y = r; y < gh - r; y++) for (var x = r; x < gw - r; x++) {
      var id = y * gw + x; if (!c.M[id] || (S.HAS[id] && S.FR[id] > D.partRootFr)) continue;
      var l = near(id, -1), rr = near(id, 1), up = near(id, -gw), dn = near(id, gw), dv = 0, m = 0;
      if (l >= 0 && rr >= 0) { dv += S.TX[rr] - S.TX[l]; m++; }
      if (up >= 0 && dn >= 0) { dv += S.TY[up] - S.TY[dn]; m++; }
      if (!m) continue;
      var v = (dv / m) / 1.2; if (v < D.partMin) continue;
      PT[id] = v > 1 ? 1 : v; n++;
    }
    c.part = PT; c.partN = n;
  }
  function partAt(c, gx, gy) {   // 3×3 최댓값
    var b = 0; for (var yy = Math.max(0, gy - 1); yy <= Math.min(c.gh - 1, gy + 1); yy++) for (var xx = Math.max(0, gx - 1); xx <= Math.min(c.gw - 1, gx + 1); xx++) { var v = c.part[yy * c.gw + xx]; if (v > b) b = v; }
    return b;
  }

  /* ── ⑤ 컬 덩어리 지도: 17b clumpsFor(뷰) — 마스크 픽셀 → 조각 번호 · 조각 폭(cm) ── */
  function bakeClump(c, cm) {
    c.cl = null;
    try {
      var cl = (typeof REGROW !== 'undefined' && REGROW.clumpsFor) ? REGROW.clumpsFor(c.angle) : null, mi = state.hairMasks && state.hairMasks[c.angle];
      if (!cl || !mi || !cl.lab || cl.n < D.clumpMinN) return;
      var kx = cl.W / (mi.w || cl.W), ky = cl.H / (mi.h || cl.H), cmPx = c.s * cm / (kx || 1);
      c.cl = { lab: cl.lab, W: cl.W, H: cl.H, kx: kx, ky: ky, wid: cl.wid, cmPx: cmPx, n: cl.n };
    } catch (e) { c.cl = null; }
  }
  function clumpAt(c, ix, iy) {  // → 조각 폭(cm) · 0 = 조각 아님
    var C = c.cl; if (!C) return -1;
    var lx = Math.floor(ix * C.kx), ly = Math.floor(iy * C.ky); if (lx < 0 || ly < 0 || lx >= C.W || ly >= C.H) return 0;
    var lb = C.lab[ly * C.W + lx]; return lb > 0 ? (C.wid[lb] || 1) * C.cmPx : 0;
  }

  function apply(strands, probe, yTop, CY, viewCal) {
    if (!D.on || !strands || !strands.length || !probe || !probe.cams || probe.cams.length < 2) return strands;
    var t0 = performance.now();
    var E = null; try { E = getScalpEllipsoid(); } catch (e) {}
    if (!E || !(E.a > 0)) return strands;
    var cm = 19; try { cm = modelCmPerUnit() || 19; } catch (e) {}
    var cams = probe.cams.filter(function (c) { return c && c.smp && c.iw > 0 && c.ih > 0 && c.s > 0 && c.sy > 0; }).map(bakeCam);
    var st = { strands: strands.length, moved: 0, skipped: 0, noSrc: 0, pts: 0, sumAbs: 0, maxAbs: 0, perView: {}, matchPts: 0, evalPts: 0, matchStrands: 0 };
    /* ① */
    var tY = performance.now();
    try { fitYaws(strands, cams, viewCal, yTop, CY, st, probe.cams); } catch (e) { console.warn(TAG + ' yaw 맞춤 실패 — 그대로', e); st.yaw = st.yaw || []; }
    st.yawMs = Math.round(performance.now() - tY);
    /* ② 준비 */
    var useStrand = D.wStrand > 0;
    cams.forEach(function (c) { bakeStrands(c, strands, yTop, CY); bakeClump(c, cm); });   // 가르마 지도가 가닥 격자에서 나와서 늘 굽음
    st.partCells = {}; st.clumpViews = []; cams.forEach(function (c) { st.partCells[c.angle] = c.partN; if (c.cl) st.clumpViews.push(c.angle + ' ' + c.cl.n); });
    st.dPts = 0; st.dPart = 0; st.dClump = 0; st.amb = 0; st.f0 = 0; st.fB = 0; st.fR = 0; st.fN = 0; st.capped = 0;
    var sepK = 0, q2 = [0, 0], rnd = 12345;
    var byName = {}; cams.forEach(function (c, i) { byName[c.angle] = i; });
    var K = D.K, span = D.spanCm / cm, ts = new Float32Array(K), dt = 2 * span / (K - 1);
    for (var k = 0; k < K; k++) ts[k] = -span + dt * k;
    sepK = Math.max(1, Math.ceil((D.sepCm / cm) / dt)); var k0 = K >> 1, capU = D.maxMoveCm / cm;
    var fk = new Float32Array(K), fu = new Float32Array(K);
    var ia2 = 1 / (E.a * E.a), ib2 = 1 / (E.b * E.b), ic2 = 1 / (E.c * E.c), sk2 = D.skullK * D.skullK;
    var sc = new Float32Array(K), smk = new Float32Array(K), usk = new Float32Array(K);
    
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2) continue;
      var ai = byName[s.srcAngle]; if (ai == null) { st.noSrc++; continue; }
      var A = cams[ai], n = P.length, tb = new Float32Array(n), wc = new Float32Array(n), mPts = 0, ePts = 0;
      for (var j = 0; j < n; j += D.stride) {
        var p = P[j], pa = P[Math.max(0, j - 1)], pb = P[Math.min(n - 1, j + 1)];
        var tx = pb.x - pa.x, ty = pb.y - pa.y, tz = pb.z - pa.z;
        var bestK = 0, best = -1e9, U = 0;
        /* 이 점이 자기 사진 A에서 독특한 자리인가 — 가르마(pA) · 컬 덩어리(wA cm) */
        proj(A, A.R, p.x, p.y - CY, p.z, yTop, CY, q2);
        var agx = (q2[0] / A.cell) | 0, agy = (q2[1] / A.cell) | 0, inA = q2[0] >= 0 && q2[1] >= 0 && agx < A.gw && agy < A.gh;
        var pA = inA && D.wPart > 0 ? partAt(A, agx, agy) : 0, wA = inA && D.wClump > 0 ? clumpAt(A, q2[0], q2[1]) : -1;
        var dA = Math.max(pA, wA > 0 ? 1 : 0); if (dA > 0) { st.dPts++; if (pA > 0) st.dPart++; if (wA > 0) st.dClump++; }
        for (k = 0; k < K; k++) {
          var t = ts[k], px = p.x + t * A.vx, py = p.y + t * A.vy, pz = p.z + t * A.vz, wy = py - CY;
          var nx = px * ia2, ny = wy * ib2, nz = pz * ic2, nl = Math.hypot(nx, ny, nz) || 1;
          var score = 0, used = 0, smt = 0, fsum = 0, fuse = 0;
          for (var ci = 0; ci < cams.length; ci++) {
            if (ci === ai) continue;
            var c = cams[ci], R = c.R;
            var face = (nx * c.vx + ny * c.vy + nz * c.vz) / nl;
            var vis = (face - D.faceMin) / (D.faceFull - D.faceMin); if (vis <= 0) continue; if (vis > 1) vis = 1;
            var lx = R[0] * px + R[1] * wy + R[2] * pz, ly = R[3] * px + R[4] * wy + R[5] * pz;
            var ix = lx / c.s + c.cx, iy = c.crownY + (yTop - (ly + CY)) / c.sy;
            var gx = (ix / c.cell) | 0, gy = (iy / c.cell) | 0, v;
            if (ix < 0 || iy < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) v = -1;
            else {
              v = 1;
              var dlx = R[0] * tx + R[1] * ty + R[2] * tz, dly = R[3] * tx + R[4] * ty + R[5] * tz;
              var ex = dlx / c.s, ey = dly / c.sy, el = Math.hypot(ex, ey);           // 화면(위 +)
              if (c.ori && el > 1e-9) {
                var id = gy * c.gw + gx, coh = c.K[id];
                if (coh > 0) { var cs = Math.cos(c.A[id] - Math.atan2(ey, ex)); v += D.wOrient * coh * (2 * cs * cs - 1); }
              }
              /* 같은 가닥: 3×3 칸에서 B 가닥 점 중 가장 가까운 것 · 뿌리→끝 방향이 같아야 */
              /* ④ 가르마는 가르마로 */
              if (pA > 0) { var pb2 = partAt(c, gx, gy); v += D.wPart * pA * (2 * pb2 - 1); fsum += vis * pb2; fuse += vis; }
              /* ⑤ 컬 덩어리는 컬 덩어리로(폭이 비슷해야) — B에 조각 지도가 있을 때만 */
              if (wA > 0 && c.cl) {
                var wB = clumpAt(c, ix, iy), cmatch = wB > 0 ? Math.exp(-Math.abs(Math.log(wA / wB)) / D.clumpWidthTol) : 0;
                v += D.wClump * (wB > 0 ? cmatch : -D.clumpMissPen); fsum += vis * cmatch; fuse += vis;
              }
              if (useStrand && c.st && el > 1e-9 && (D.strandAll || dA > 0)) {
                var S = c.st, bd = 1e18, bi = -1, xx, yy;
                for (yy = Math.max(0, gy - 1); yy <= Math.min(c.gh - 1, gy + 1); yy++) for (xx = Math.max(0, gx - 1); xx <= Math.min(c.gw - 1, gx + 1); xx++) {
                  var id2 = yy * c.gw + xx; if (!S.HAS[id2]) continue;
                  var ddx = S.PX[id2] - ix, ddy = S.PY[id2] - iy, d2 = ddx * ddx + ddy * ddy; if (d2 < bd) { bd = d2; bi = id2; }
                }
                if (bi >= 0) {
                  var sg = D.strandSigmaCells * c.cell, cpol = (S.TX[bi] * ex + S.TY[bi] * ey) / el;   // 둘 다 화면 위 + 관례 · 뿌리→끝
                  if (cpol > 0) { var m = Math.exp(-bd / (sg * sg)) * cpol * (D.strandAll ? 1 : dA); v += D.wStrand * m; smt += vis * m; }
                }
              }
            }
            score += vis * v; used += vis;
          }
          if ((px * px) * ia2 + (wy * wy) * ib2 + (pz * pz) * ic2 < sk2) score -= D.wSkull;
          score -= D.wMove * Math.abs(t) * used;
          sc[k] = score; usk[k] = used; smk[k] = smt; fk[k] = fsum; fu[k] = fuse; if (used > U) U = used;
          if (score > best) { best = score; bestK = k; }
        }
        /* 포물선 보간 — 후보 간격보다 촘촘하게 */
        var tBest = ts[bestK];
        if (bestK > 0 && bestK < K - 1) { var y0 = sc[bestK - 1], y1 = sc[bestK], y2 = sc[bestK + 1], den = y0 - 2 * y1 + y2; if (den < -1e-9) tBest += Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) * dt; }
        /* 애매하면 안 옮김 — sepK 넘게 떨어진 차선과의 차가 믿음 무게 */
        var second = -1e9; for (k = 0; k < K; k++) if (Math.abs(k - bestK) > sepK && sc[k] > second) second = sc[k];
        var margin = best - second;
        if (U > 0.2 && margin < D.marginMin) { st.amb++; tb[j] = 0; wc[j] = 0; }
        else { tb[j] = tBest; wc[j] = U > 0.2 ? Math.max(0, margin) : 0; }
        /* 기준선 — 독특한 점의 특징 일치: 안 옮겼을 때(t=0) · 고른 깊이 · 아무 깊이 */
        if (dA > 0 && fu[k0] > 0 && fu[bestK] > 0) {
          rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; var kr = rnd % K;
          st.f0 += fk[k0] / fu[k0]; st.fB += fk[bestK] / fu[bestK]; st.fR += fu[kr] > 0 ? fk[kr] / fu[kr] : 0; st.fN++;
        }
        if (U > 0.2) { ePts++; if (usk[bestK] > 0 && smk[bestK] / usk[bestK] > 0.5) mPts++; }
      }
      st.evalPts += ePts; st.matchPts += mPts; if (ePts && mPts >= 0.3 * ePts) st.matchStrands++;
      if (D.stride > 1) for (j = 0; j < n; j++) if (j % D.stride) { var j0 = j - j % D.stride, j1 = Math.min(n - 1, j0 + D.stride); if (j1 % D.stride) j1 = j0; var f = j1 > j0 ? (j - j0) / (j1 - j0) : 0; tb[j] = tb[j0] * (1 - f) + tb[j1] * f; wc[j] = wc[j0] * (1 - f) + wc[j1] * f; }
      var wsum = 0; for (j = 0; j < n; j++) wsum += wc[j];
      if (wsum < D.minConfFrac * n) { st.skipped++; continue; }
      var r = Math.min(D.smoothR, (n - 1) >> 1), tt = tb, w0 = new Float32Array(n);
      for (j = 0; j < n; j++) w0[j] = wc[j] + 1e-3;
      for (var pass = 0; pass < 2; pass++) {
        var nt = new Float32Array(n);
        for (j = 0; j < n; j++) { var a = 0, b = 0; for (var q = Math.max(0, j - r); q <= Math.min(n - 1, j + r); q++) { a += tt[q] * w0[q]; b += w0[q]; } nt[j] = b > 0 ? a / b : tt[j]; }
        tt = nt;
      }
      var np = new Array(n);
      for (j = 0; j < n; j++) {
        var o = P[j], dd = tt[j];
        if (dd > capU) { dd = capU; st.capped++; } else if (dd < -capU) { dd = -capU; st.capped++; }
        tt[j] = dd;
        np[j] = Object.assign({}, o, { x: o.x + dd * A.vx, y: o.y + dd * A.vy, z: o.z + dd * A.vz });
        var ad = Math.abs(dd) * cm; st.sumAbs += ad; if (ad > st.maxAbs) st.maxAbs = ad; st.pts++;
      }
      s.pts = np; st.moved++;
      var pv = st.perView[s.srcAngle] || (st.perView[s.srcAngle] = { moved: 0, sum: 0, n: 0 });
      pv.moved++; for (j = 0; j < n; j++) { pv.sum += tt[j] * cm; pv.n++; }
    }
    cams.forEach(function (c) { c.st = null; c.part = null; c.cl = null; });
    st.ms = Math.round(performance.now() - t0);
    D.stats = st;
    D.lines().forEach(function (l) { console.log(l); });
    return strands;
  }

  D.apply = function (strands, probe, yTop, CY, viewCal) { try { return apply(strands, probe, yTop, CY, viewCal); } catch (e) { console.warn(TAG + ' 실패 — lift0 그대로', e); return strands; } };
  D.lines = function () {
    var s = D.stats; if (!s) return [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 아직 안 돌았음'];
    var L = [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 옮김 ' + s.moved + '/' + s.strands + ' · 그대로 ' + s.skipped + '(다른 사진이 거의 못 봄) · 점당 평균 ' + (s.pts ? (s.sumAbs / s.pts).toFixed(1) : 0) + 'cm(최대 ' + s.maxAbs.toFixed(1) + ') · ' + s.ms + 'ms · ' +
      Object.keys(s.perView).map(function (k) { var v = s.perView[k]; return k + ' ' + v.moved + '가닥 ' + (v.sum / Math.max(1, v.n)).toFixed(1) + 'cm'; }).join(' · ') + ' (− = 그 사진 카메라에서 멀어짐)'];
    L.push('  ① 실루엣 yaw 맞춤' + (D.yawFit ? '(±' + D.yawSpan + '° · ' + (s.yawMs || 0) + 'ms · 정면 고정 · 머리 안 P / 덮음 R)' : ' 꺼짐') + (s.yaw && s.yaw.length ? ' — ' + s.yaw.map(function (y) {
      if (y.why) return y.v + ' ' + y.why;
      return y.v + ' ' + y.from + '°' + (y.used ? '→' + (y.from + y.d).toFixed(1) + '°(' + (y.d > 0 ? '+' : '') + y.d + '° · 가닥 ' + y.strands + ' 같이 돌림)' : ' 그대로(최선 ' + (y.d > 0 ? '+' : '') + y.d + '° · 나아짐 ' + y.gain + ')') +
        ' P ' + Math.round(y.P0 * 100) + '→' + Math.round(y.P1 * 100) + '% R ' + Math.round(y.R0 * 100) + '→' + Math.round(y.R1 * 100) + '%';
    }).join(' · ') : ''));
    L.push('  ② 같은 가닥 찾기' + (D.wStrand > 0 ? ' — 고른 깊이에서 다른 사진 가닥과 같은 방향으로 겹친 점 ' + (s.evalPts ? Math.round(100 * s.matchPts / s.evalPts) : 0) + '% (' + s.matchPts + '/' + s.evalPts + ') · 짝 찾은 가닥(점 30% 이상) ' + s.matchStrands + ' · 무게 ' + D.wStrand + ' (끄기 LIFT_DEPTH.wStrand=0)' : ' 꺼짐'));
    L.push('  ④ 가르마·가마' + (D.wPart > 0 ? ' — 칸 ' + Object.keys(s.partCells || {}).map(function (k) { return k + ' ' + s.partCells[k]; }).join(' · ') + ' · 이 자리 점 ' + (s.dPart || 0) + ' (끄기 LIFT_DEPTH.wPart=0)' : ' 꺼짐'));
    L.push('  ⑤ 컬 덩어리' + (D.wClump > 0 ? ' — 조각 지도 ' + ((s.clumpViews && s.clumpViews.length) ? s.clumpViews.join(' · ') : '없음(곧은 머리이거나 ' + D.clumpMinN + '개 미만)') + ' · 이 자리 점 ' + (s.dClump || 0) + ' (끄기 LIFT_DEPTH.wClump=0)' : ' 꺼짐'));
    L.push('  기준선(독특한 점 ' + (s.fN || 0) + '개의 특징 일치 · 높을수록 맞음) — 안 옮김 ' + (s.fN ? Math.round(100 * s.f0 / s.fN) : '-') + '% · 아무 깊이 ' + (s.fN ? Math.round(100 * s.fR / s.fN) : '-') + '% · 고른 깊이 ' + (s.fN ? Math.round(100 * s.fB / s.fN) : '-') + '%  ← 고른 깊이가 둘보다 확실히 높아야 제 역할');
    L.push('  애매해서 안 옮긴 점 ' + (s.amb || 0) + ' (차선과 차 < ' + D.marginMin + ' · 차선은 ' + D.sepCm + 'cm 밖) · 상한 ' + D.maxMoveCm + 'cm에 걸린 점 ' + (s.capped || 0));
    return L;
  };
  console.log(TAG + ' 설치 — ① yaw 맞춤 기본 꺼짐(PnP 그대로) → ② 자기 사진 시선 따라 앞뒤로만 옮기며 다른 사진의 머리 영역·결·같은 가닥에 맞춤 · 끄기 LIFT_DEPTH.on=false');
  return D;
})();
