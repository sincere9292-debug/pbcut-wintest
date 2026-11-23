// 색·화질 2차 검증: 캡컷 9.8 조정 항목·스코프·조정 레이어·스마트 제안·LUT 내보내기가 「의도한 방향으로 수치가 바뀌는가」를
// 정답을 아는 합성 이미지로 잰다(렌더링만 되는지가 아니라 맞게 되는지). 미리보기·내보내기 같은 결과도 확인한다.
//   ONLY=<정규식> node scripts/verify-color2.mjs   (일부만 실행: scopes|adjust|layer|smart|lut|export|audio)
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const fx = join(root, 'test-media', 'pro');
const out = join(root, 'test-media', 'out');
mkdirSync(fx, { recursive: true });
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);
const f1 = (v) => (typeof v === 'number' ? v.toFixed(1) : String(v));

// ---------- 재료(영상·소리) ----------
const red = join(fx, 'red.png');
if (!existsSync(red)) ff('-f', 'lavfi', '-i', 'color=c=0xd02020:s=320x320', '-frames:v', '1', red);
const blue = join(fx, 'blue.png');
if (!existsSync(blue)) ff('-f', 'lavfi', '-i', 'color=c=0x2050d0:s=320x320', '-frames:v', '1', blue);
// 흔들리는 영상·안정된 영상: 무늬가 있는 같은 바탕에서 800×500 중 640×360 을 잘라 낸다(흔들림은 프레임마다 ±24px 무작위)
const base = join(fx, 'c2_texture.png');
if (!existsSync(base)) ff('-f', 'lavfi', '-i', 'testsrc=s=800x500:d=1', '-frames:v', '1', base);
const shaky = join(fx, 'c2_shaky.mp4');
const steady = join(fx, 'c2_steady.mp4');
if (!existsSync(shaky)) ff('-loop', '1', '-i', base, '-t', '4', '-r', '30', '-vf', "crop=640:360:x='80+(random(0)-0.5)*48':y='70+(random(0)-0.5)*48'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', shaky);
if (!existsSync(steady)) ff('-loop', '1', '-i', base, '-t', '4', '-r', '30', '-vf', 'crop=640:360:80:70', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', steady);
// 소리 재료: 작은 소리(-35 dB 쯤) / 바닥 잡음이 큰 소리 / 깨끗하고 적당한 소리
const quiet = join(fx, 'c2_quiet.mp4');
const noisyAud = join(fx, 'c2_noisy_audio.mp4');
const goodAud = join(fx, 'c2_good_audio.mp4');
const vsrc = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=6'];
const burst = "aevalsrc='if(lt(mod(t,1),0.4),sin(2*PI*440*t),0)*AMP':s=48000:d=6";
if (!existsSync(quiet)) ff(...vsrc, '-f', 'lavfi', '-i', burst.replace('AMP', '0.012'), '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', quiet);
if (!existsSync(goodAud)) ff(...vsrc, '-f', 'lavfi', '-i', burst.replace('AMP', '0.5'), '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', goodAud);
if (!existsSync(noisyAud)) ff(...vsrc, '-f', 'lavfi', '-i', burst.replace('AMP', '0.5'), '-f', 'lavfi', '-i', 'anoisesrc=d=6:c=white:a=0.12:r=48000', '-filter_complex', '[1:a][2:a]amix=inputs=2:duration=first:normalize=0[a]', '-map', '0:v', '-map', '[a]', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', noisyAud);

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
await win.setViewportSize?.({ width: 1500, height: 950 }).catch(() => {});
const S = (fn, arg) => win.evaluate(fn, arg);

// ---------- 페이지 안 도우미: 합성 이미지 만들기 · 합성기로 그리기 · 수치 재기 ----------
await win.evaluate(() => {
  const ZERO = { brightness: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0, dehaze: 0, clarity: 0, blacks: 0, whites: 0, brilliance: 0, vibrance: 0, backlight: 0, soften: 0, detail: 0, skinProtect: 0 };
  const T = {
    ZERO,
    /** w×h 캔버스. fn(x,y) → [r,g,b] 0..255 */
    make(w, h, fn) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      const im = g.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = fn(x, y);
        const o = (y * w + x) * 4;
        im.data[o] = v[0]; im.data[o + 1] = v[1]; im.data[o + 2] = v[2]; im.data[o + 3] = 255;
      }
      g.putImageData(im, 0, 0);
      return c;
    },
    /** 합성기(미리보기·내보내기와 같은 renderFrame)로 한 장면을 그려 화소를 돌려준다 */
    render(src, patch = {}, adjust = {}, opts = {}) {
      const h = window.__hanra;
      const W = src.width, H = src.height;
      const media = { id: 'm', name: 'm', path: '', playPath: '', kind: 'image', duration: 1, width: W, height: H, fps: 30, hasAudio: false, status: 'ready' };
      const clip = { id: 'c', type: 'media', mediaId: 'm', start: 0, duration: 2, in: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, muted: false, fit: 'cover', flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0 }, filter: 'none', filterAmount: 1, adjust: { ...ZERO, ...adjust }, effects: [], bgRemove: false, transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }, keyframes: {}, ...patch };
      const project = { version: 1, id: 'p', name: 'p', width: W, height: H, fps: 30, background: { mode: 'color', color: '#000000', blur: 0 }, tracks: [{ id: 't', kind: 'video', name: 't', muted: false, hidden: false, locked: false, clips: [clip], role: 'main' }], media: { m: media }, loudnorm: false };
      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d', { alpha: false, willReadFrequently: true });
      h.compositor.renderFrame(ctx, project, 0.5, { getFrame: () => ({ image: src, width: W, height: H }), quality: opts.quality ?? 'preview' });
      return ctx.getImageData(0, 0, W, H).data;
    },
    luma: (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2],
    /** 루마 분위수(0..255) */
    pct(d, q, box) {
      const arr = [];
      const [x0, y0, x1, y1, W] = box ?? [0, 0, 0, 0, 0];
      if (!box) for (let i = 0; i < d.length; i += 4) arr.push(T.luma(d, i));
      else for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) arr.push(T.luma(d, (y * W + x) * 4));
      arr.sort((a, b) => a - b);
      return arr[Math.min(arr.length - 1, Math.floor(q * arr.length))];
    },
    std(d) {
      let s = 0, s2 = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const y = T.luma(d, i); s += y; s2 += y * y; n++; }
      return Math.sqrt(s2 / n - (s / n) ** 2);
    },
    mean(d, W, x0, y0, x1, y1) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * W + x) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; n++; }
      return [r / n, g / n, b / n];
    },
    meanY(d) { let s = 0; for (let i = 0; i < d.length; i += 4) s += T.luma(d, i); return s / (d.length / 4); },
    chroma: (c) => Math.max(...c) - Math.min(...c),
    /** 가로 이웃 밝기 차의 평균 = 윤곽의 세기 */
    grad(d, W, H) {
      let s = 0, n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W - 1; x++) { s += Math.abs(T.luma(d, (y * W + x) * 4) - T.luma(d, (y * W + x + 1) * 4)); n++; }
      return s / n;
    },
    mad(a, b) { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4 * 3); },
  };
  window.__t = T;
});

// 미리보기 캔버스(.stage canvas)에서 한 점들의 화소
const PIX = `(async (pts) => {
  await new Promise((r) => setTimeout(r, 500));
  const c = document.querySelector('.stage canvas');
  const g = c.getContext('2d');
  return pts.map(([x, y]) => Array.from(g.getImageData(Math.round(x * (c.width - 1)), Math.round(y * (c.height - 1)), 1, 1).data.slice(0, 3)));
})`;
const pix = (pts) => win.evaluate(`${PIX}(${JSON.stringify(pts)})`);
const fresh = (aspect = '1:1') =>
  S((aspect) => {
    const st = window.__hanra.useEditor.getState();
    st.setAspect(aspect);
    st.commit((p) => {
      p.tracks.forEach((t) => (t.clips = []));
      p.tracks = p.tracks.filter((t) => ['main', 'voice', 'bgm', 'caption'].includes(t.role) || t.name === '텍스트' || t.name === '오버레이');
      p.background = { mode: 'color', color: '#000000', blur: 40 };
      delete p.multicam;
    });
    st.select([]);
    st.setTime(0);
  }, aspect);

// =====================================================================================
// 1) 새 조정 항목 9가지: 의도한 방향으로 수치가 바뀐다
// =====================================================================================
if (want('adjust')) {
  // 합성 재료: 질감 있는 장면 J(검사무늬+부드러운 번짐) · 안개 낀 J · 그림자/하이라이트 램프 · 피부·푸른·초록 조각
  const r = await S(() => {
    const T = window.__t;
    const out = {};
    const W = 640, H = 360;
    // 무작위지만 매번 같은 값
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const cell = Array.from({ length: 40 * 23 }, () => 0.05 + rnd() * 0.9);
    const J = (x, y) => cell[Math.floor(y / 16) * 40 + Math.floor(x / 16)] * 0.7 + 0.3 * (x / W);
    // 1) 디헤이즈: 안개(t=0.55, 빛 0.92) 낀 장면
    const hazy = T.make(W, H, (x, y) => { const v = (J(x, y) * 0.55 + 0.92 * 0.45) * 255; return [v, v * 0.98, v * 0.96]; });
    const h0 = T.render(hazy);
    const hP = T.render(hazy, {}, { dehaze: 0.8 });
    const hN = T.render(hazy, {}, { dehaze: -0.8 });
    out.dehaze = { std0: T.std(h0), stdP: T.std(hP), stdN: T.std(hN) };
    // 2) 블랙·화이트 레벨: 0→255 램프
    const ramp = T.make(W, H, (x) => { const v = (x / (W - 1)) * 255; return [v, v, v]; });
    const q0 = T.render(ramp);
    const lv = (adj) => { const d = T.render(ramp, {}, adj); return { p5: T.pct(d, 0.05), p95: T.pct(d, 0.95) }; };
    out.levels = { base: { p5: T.pct(q0, 0.05), p95: T.pct(q0, 0.95) }, blackDown: lv({ blacks: -0.5 }), blackUp: lv({ blacks: 0.6 }), whiteUp: lv({ whites: 0.6 }), whiteDown: lv({ whites: -0.6 }) };
    // 3) 피부톤 보호: 피부 (224,172,140) · 파랑 (60,140,200) · 초록 (80,170,70) 조각 세 개
    const patches = T.make(W, H, (x) => (x < W / 3 ? [224, 172, 140] : x < (2 * W) / 3 ? [60, 140, 200] : [80, 170, 70]));
    const area = (d, i) => T.mean(d, W, Math.floor((i * W) / 3) + 20, 100, Math.floor(((i + 1) * W) / 3) - 20, 260);
    const base = T.render(patches);
    const sat = T.render(patches, {}, { saturation: 0.8 });
    const satP = T.render(patches, {}, { saturation: 0.8, skinProtect: 1 });
    const C = (d, i) => T.chroma(area(d, i));
    out.skin = { skin0: C(base, 0), skinSat: C(sat, 0), skinSatP: C(satP, 0), blue0: C(base, 1), blueSat: C(sat, 1), blueSatP: C(satP, 1), green0: C(base, 2), greenSat: C(sat, 2), greenSatP: C(satP, 2) };
    // 4) 역광 보정: 왼쪽 어두움(≈30) · 오른쪽 밝음(≈200), 약한 질감
    const back = T.make(W, H, (x, y) => { const n = ((x * 7 + y * 13) % 11) - 5; const v = (x < W / 2 ? 30 : 200) + n; return [v, v, v]; });
    const b0 = T.render(back), b1 = T.render(back, {}, { backlight: 0.8 });
    const dark = (d) => T.mean(d, W, 40, 60, 240, 300)[0], bright = (d) => T.mean(d, W, 400, 60, 600, 300)[0];
    out.backlight = { dark0: dark(b0), dark1: dark(b1), bright0: bright(b0), bright1: bright(b1) };
    // 5) 선명도·디테일·부드럽게: 번진 검사무늬(8px)
    const sc = document.createElement('canvas'); sc.width = W; sc.height = H;
    const sg = sc.getContext('2d'); sg.fillStyle = '#595959'; sg.fillRect(0, 0, W, H); sg.fillStyle = '#a6a6a6';
    for (let y = 0; y < H; y += 8) for (let x = 0; x < W; x += 8) if (((x + y) / 8) % 2 === 0) sg.fillRect(x, y, 8, 8);
    const soft = document.createElement('canvas'); soft.width = W; soft.height = H;
    const og = soft.getContext('2d'); og.filter = 'blur(2px)'; og.drawImage(sc, 0, 0);
    const g0 = T.grad(T.render(soft), W, H);
    out.sharp = { base: g0, clarity: T.grad(T.render(soft, {}, { clarity: 0.8 }), W, H), detail: T.grad(T.render(soft, {}, { detail: 0.8 }), W, H), soften: T.grad(T.render(soft, {}, { soften: 0.8 }), W, H), clarityNeg: T.grad(T.render(soft, {}, { clarity: -0.8 }), W, H) };
    // 6) 브릴리언스: 램프의 그림자(왼쪽 15%)는 올라가고 하이라이트(오른쪽 5%)는 내려간다
    const lo = (d) => T.mean(d, W, 10, 60, Math.floor(W * 0.15), 300)[0], hi = (d) => T.mean(d, W, Math.floor(W * 0.95), 60, W - 2, 300)[0];
    const br = T.render(ramp, {}, { brilliance: 0.8 });
    out.brilliance = { lo0: lo(q0), lo1: lo(br), hi0: hi(q0), hi1: hi(br) };
    // 7) 색 부스트: 덜 진한 색(150,130,120)은 더 키우고 진한 색(220,40,40)은 덜 키운다
    const vv = T.make(W, H, (x) => (x < W / 2 ? [150, 130, 120] : [220, 40, 40]));
    const v0 = T.render(vv), v1 = T.render(vv, {}, { vibrance: 0.8 });
    const cL = (d) => T.chroma(T.mean(d, W, 40, 60, 280, 300)), cH = (d) => T.chroma(T.mean(d, W, 360, 60, 600, 300));
    out.vibrance = { low0: cL(v0), low1: cL(v1), high0: cH(v0), high1: cH(v1) };
    return out;
  });
  const d = r.dehaze;
  ok('dehaze: hazy scene gets more contrast (luma std ↑ ≥ 25%), negative adds haze (std ↓)', d.stdP > d.std0 * 1.25 && d.stdN < d.std0 * 0.9, `std ${f1(d.std0)} → +${f1(d.stdP)} / −${f1(d.stdN)}`);
  const L = r.levels;
  ok('black level down: darkest 5% luma drops', L.blackDown.p5 < L.base.p5 - 8, `p5 ${f1(L.base.p5)} → ${f1(L.blackDown.p5)}`);
  ok('black level up: darkest 5% luma rises', L.blackUp.p5 > L.base.p5 + 8, `p5 ${f1(L.base.p5)} → ${f1(L.blackUp.p5)}`);
  ok('white level up: brightest 5% rises · down: falls', L.whiteUp.p95 > L.base.p95 + 6 && L.whiteDown.p95 < L.base.p95 - 12, `p95 ${f1(L.base.p95)} → +${f1(L.whiteUp.p95)} / −${f1(L.whiteDown.p95)}`);
  const k = r.skin;
  const dSkin = k.skinSat - k.skin0, dSkinP = k.skinSatP - k.skin0;
  const dBlue = k.blueSat - k.blue0, dBlueP = k.blueSatP - k.blue0, dGreen = k.greenSat - k.green0, dGreenP = k.greenSatP - k.green0;
  ok('skin protect: skin chroma barely moves (≤ 25% of the unprotected change) while saturation +80 raises it a lot without', dSkin > 40 && Math.abs(dSkinP) < dSkin * 0.25, `skin chroma ${f1(k.skin0)} → ${f1(k.skinSat)} (no protect) / ${f1(k.skinSatP)} (protect)`);
  ok('skin protect: non-skin colours (blue, green) still saturate the same', dBlue > 25 && dBlueP > dBlue * 0.9 && dGreen > 25 && dGreenP > dGreen * 0.9, `blue +${f1(dBlue)}/+${f1(dBlueP)} · green +${f1(dGreen)}/+${f1(dGreenP)}`);
  const bl = r.backlight;
  ok('backlight fix: dark side rises ≥ 30, bright side unchanged (≤ 4)', bl.dark1 > bl.dark0 + 30 && Math.abs(bl.bright1 - bl.bright0) < 4, `dark ${f1(bl.dark0)} → ${f1(bl.dark1)} · bright ${f1(bl.bright0)} → ${f1(bl.bright1)}`);
  const sh = r.sharp;
  ok('clarity + detail raise edge strength (≥ +12%), soften lowers it (≤ −15%), clarity− lowers', sh.clarity > sh.base * 1.12 && sh.detail > sh.base * 1.12 && sh.soften < sh.base * 0.85 && sh.clarityNeg < sh.base, `grad ${f1(sh.base)} → clarity ${f1(sh.clarity)} · detail ${f1(sh.detail)} · soften ${f1(sh.soften)} · clarity− ${f1(sh.clarityNeg)}`);
  const bn = r.brilliance;
  ok('brilliance: shadows lifted (≥ +8), highlights pulled back (≥ −4)', bn.lo1 > bn.lo0 + 8 && bn.hi1 < bn.hi0 - 4, `shadow ${f1(bn.lo0)} → ${f1(bn.lo1)} · highlight ${f1(bn.hi0)} → ${f1(bn.hi1)}`);
  const vb = r.vibrance;
  ok('vibrance: low-saturation colour boosted more (relative) than high-saturation', (vb.low1 - vb.low0) / vb.low0 > 0.3 && (vb.low1 - vb.low0) / vb.low0 > 2 * ((vb.high1 - vb.high0) / vb.high0), `low ${f1(vb.low0)} → ${f1(vb.low1)} · high ${f1(vb.high0)} → ${f1(vb.high1)}`);
}

// =====================================================================================
// 2) 비디오 스코프: 히스토그램 합 = 화소 수, 미리보기와 연결
// =====================================================================================
if (want('scopes')) {
  const r = await S(() => {
    const T = window.__t, sc = window.__hanra.scopes;
    // 정답을 아는 이미지: 왼쪽 절반 (200,100,50), 오른쪽 절반 회색 128
    const c = T.make(160, 90, (x) => (x < 80 ? [200, 100, 50] : [128, 128, 128]));
    const s = sc.scopesOf(c, 160);
    const sum = sc.histSum;
    return {
      pixels: s.pixels, w: s.w, h: s.h,
      sums: [sum(s.hist.r), sum(s.hist.g), sum(s.hist.b), sum(s.hist.y), sum(s.vec), sum(s.wave), sum(s.parade.r), sum(s.parade.g), sum(s.parade.b)],
      r200: s.hist.r[200], r128: s.hist.r[128], g100: s.hist.g[100],
      colSum: [0, 79, 80, 159].map((x) => { let t = 0; for (let i = 0; i < 256; i++) t += s.wave[x * 256 + i]; return t; }),
      waveY: s.wave[10 * 256 + Math.round(0.2126 * 200 + 0.7152 * 100 + 0.0722 * 50)],
    };
  });
  ok('scope data: every histogram/trace sums to the pixel count', r.pixels === r.w * r.h && r.sums.every((v) => v === r.pixels), `${r.pixels} px · sums ${r.sums}`);
  ok('scope data: histogram bins hold the exact known colours; each waveform column sums to image height', r.r200 === 80 * 90 && r.r128 === 80 * 90 && r.g100 === 80 * 90 && r.colSum.every((v) => v === 90) && r.waveY === 90, `r200 ${r.r200} · r128 ${r.r128} · columns ${r.colSum} · waveY ${r.waveY}`);

  // 미리보기와 연결: 사진 한 장 → 스코프 패널을 켜면 현재 프레임 기준으로 그려진다
  await fresh('1:1');
  await S(async ({ red }) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const [id] = await h.importPaths([red]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    h.useEditor.getState().updateClip(cid, { fit: 'cover' }, false);
    h.useEditor.getState().select([cid]);
    h.useEditor.getState().setTime(0.5);
    void st;
  }, { red });
  await win.click('button[aria-label="비디오 스코프"]');
  await win.waitForSelector('.scopes-panel');
  await win.waitForTimeout(600);
  const p1 = await S(() => {
    const el = document.querySelector('.scopes-panel');
    const sc = window.__hanra.scopesPanel.lastScope;
    const sum = window.__hanra.scopes.histSum;
    const centre = (s) => { let near = 0, all = 0; for (let cr = 0; cr < 256; cr++) for (let cb = 0; cb < 256; cb++) { const n = s.vec[cr * 256 + cb]; all += n; if (Math.hypot(cb - 128, cr - 128) < 4) near += n; } return near / all; };
    return { pixels: +el.dataset.pixels, ysum: +el.dataset.histSum, rsum: sum(sc.hist.r), redPeak: sc.hist.r.indexOf(Math.max(...sc.hist.r)), centre: centre(sc), tabs: [...el.querySelectorAll('[role=tab]')].map((b) => b.textContent) };
  });
  ok('scope panel: opens from the preview toolbar with 4 modes; histogram sum = pixel count of the live frame', p1.pixels > 1000 && p1.ysum === p1.pixels && p1.rsum === p1.pixels && p1.tabs.join() === '파형,RGB 퍼레이드,벡터스코프,히스토그램', `${p1.pixels} px · ${p1.tabs}`);
  ok('scope panel: red photo → red histogram peak near 208, vectorscope far from the centre', p1.redPeak > 190 && p1.redPeak < 225 && p1.centre < 0.05, `red peak ${p1.redPeak} · centre share ${p1.centre.toFixed(3)}`);
  // 모드마다 그림이 다르고 비어 있지 않다
  const hashes = [];
  for (const nm of ['파형', 'RGB 퍼레이드', '벡터스코프', '히스토그램']) {
    await win.click(`.scopes-panel [role=tab]:has-text("${nm}")`);
    await win.waitForTimeout(150);
    hashes.push(await S(() => {
      const c = document.querySelector('.scopes-panel canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0, h = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; h = (h * 31 + d[i] + 3 * d[i + 1] + 7 * d[i + 2]) >>> 0; }
      return { lit, h };
    }));
  }
  ok('scope panel: four modes draw four different non-empty pictures', hashes.every((x) => x.lit > 200) && new Set(hashes.map((x) => x.h)).size === 4, hashes.map((x) => x.lit).join('/'));
  // 화면이 바뀌면 스코프도 따라간다: 흑백 필터 → 벡터스코프가 가운데로 모인다
  await S(() => {
    const st = window.__hanra.useEditor.getState();
    st.updateClip(st.selection[0], { filter: 'mono', filterAmount: 1 }, false);
    st.setTime(0.5 + Math.random() * 0.01);
  });
  await win.waitForTimeout(700);
  const p2 = await S(() => {
    const sc = window.__hanra.scopesPanel.lastScope;
    let near = 0, all = 0;
    for (let cr = 0; cr < 256; cr++) for (let cb = 0; cb < 256; cb++) { const n = sc.vec[cr * 256 + cb]; all += n; if (Math.hypot(cb - 128, cr - 128) < 4) near += n; }
    return near / all;
  });
  ok('scope panel follows the picture: grayscale filter → vectorscope collapses to the centre', p2 > 0.9, `centre share ${p1.centre.toFixed(3)} → ${p2.toFixed(3)}`);
  await win.click('.scopes-panel button:has-text("닫기")');
  ok('scope panel: closes', (await win.locator('.scopes-panel').count()) === 0);
}

// =====================================================================================
// 3) 조정 레이어: 아래 클립 2개에 동시에 적용, 시간 범위 밖은 그대로, 저장·불러오기, 키프레임 세기
// =====================================================================================
if (want('layer')) {
  await fresh('1:1');
  const ids = await S(async ({ red, blue }) => {
    const h = window.__hanra;
    const [a, b] = await h.importPaths([red, blue]);
    const st = h.useEditor.getState();
    const c1 = st.placeMedia(a, { start: 0 });
    const c2 = h.useEditor.getState().placeMedia(b, { start: 0 });
    h.useEditor.getState().select([c1, c2]);
    h.layouts.applyLayout('lr', 0);
    const s2 = h.useEditor.getState();
    s2.select([]);
    // 클립 길이를 2초로 줄이고 그 뒤(2~4초)에는 조정 레이어가 없는 구간을 만든다
    s2.commit((p) => { for (const t of p.tracks) for (const c of t.clips) if (c.type === 'media') c.duration = 4; });
    h.useEditor.getState().setTime(0.5);
    return { c1, c2 };
  }, { red, blue });
  const before = await pix([[0.25, 0.5], [0.75, 0.5]]);
  ok('layer setup: left red, right blue', before[0][0] > 150 && before[0][2] < 80 && before[1][2] > 150 && before[1][0] < 80, JSON.stringify(before));
  // 조정 레이어를 0~2초에 올리고 흑백 필터를 건다(레이어는 클립이 아니라 화면 전체에 걸리므로 두 클립이 함께 바뀌어야 한다)
  const layerId = await S(() => {
    const h = window.__hanra;
    const id = h.adjustLayer.addAdjustLayer({ start: 0, duration: 2 });
    h.useEditor.getState().updateClip(id, { filter: 'mono', filterAmount: 1 }, false);
    h.useEditor.getState().setTime(0.5 + Math.random() * 0.01);
    return id;
  });
  const after = await pix([[0.25, 0.5], [0.75, 0.5]]);
  const gray = (c) => Math.max(...c) - Math.min(...c) < 12;
  ok('adjustment layer: BOTH clips underneath turn grayscale at once', gray(after[0]) && gray(after[1]) && after[0][0] > 20 && after[1][0] > 20, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  const outside = await S(async () => { window.__hanra.useEditor.getState().setTime(3); return 1; }).then(() => pix([[0.25, 0.5], [0.75, 0.5]]));
  ok('adjustment layer: no effect outside its time range (t=3s keeps colours)', outside[0][0] > 150 && outside[0][2] < 80 && outside[1][2] > 150, JSON.stringify(outside));
  const info = await S((id) => {
    const p = window.__hanra.useEditor.getState().project;
    const tr = p.tracks.find((t) => t.clips.some((c) => c.id === id));
    const vids = p.tracks.filter((t) => t.kind === 'video');
    return { track: tr.name, kind: tr.kind, above: vids.indexOf(tr), type: tr.clips.find((c) => c.id === id).type };
  }, layerId);
  ok('adjustment layer: lives on its own video track above the clips it covers', info.type === 'adjust' && info.kind === 'video' && info.above === 0, JSON.stringify(info));
  // 세기: 키프레임 없이 불투명도 50% → 반쯤 흑백
  await S((id) => {
    const st = window.__hanra.useEditor.getState();
    st.updateClip(id, { transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 0.5 } }, false);
    st.setTime(0.5 + Math.random() * 0.01);
  }, layerId);
  const half = await pix([[0.25, 0.5]]);
  const ch = Math.max(...half[0]) - Math.min(...half[0]), ch0 = Math.max(...before[0]) - Math.min(...before[0]);
  ok('adjustment layer: strength (opacity) 50% blends halfway between original and graded', ch > 12 && ch < ch0 * 0.8, `chroma ${ch0} → ${ch} (graded ≈ 0)`);
  // 필터가 아닌 보정·효과도 같은 경로: 밝기 −0.6 이 아래 두 클립 모두를 어둡게
  await S((id) => {
    const st = window.__hanra.useEditor.getState();
    st.updateClip(id, { filter: 'none', adjust: { brightness: -0.7, contrast: 0, saturation: 0, temperature: 0, tint: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0, dehaze: 0, clarity: 0, blacks: 0, whites: 0, brilliance: 0, vibrance: 0, backlight: 0, soften: 0, detail: 0, skinProtect: 0 }, transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 } }, false);
    st.setTime(0.5 + Math.random() * 0.01);
  }, layerId);
  const dark = await pix([[0.25, 0.5], [0.75, 0.5]]);
  ok('adjustment layer: brightness −70 darkens both clips underneath', dark[0][0] < before[0][0] * 0.65 && dark[1][2] < before[1][2] * 0.65, `${JSON.stringify(before)} → ${JSON.stringify(dark)}`);
  // 고급 보정(디헤이즈 등)·효과도 레이어에 걸린다: 효과 하나(흑백 깜빡임 대신 mirror)로 구조 변화 확인 대신 새 항목 vibrance 로
  // 저장 → 불러오기(.hcut 은 JSON) 뒤에도 같은 결과
  const reload = await S(async () => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const json = JSON.stringify(st.project);
    const proj = JSON.parse(json);
    st.load(proj, null);
    h.useEditor.getState().setTime(0.5 + Math.random() * 0.01);
    const c = h.useEditor.getState().project.tracks.flatMap((t) => t.clips).find((x) => x.type === 'adjust');
    return { type: c?.type, b: c?.adjust.brightness, dur: c?.duration };
  });
  const dark2 = await pix([[0.25, 0.5], [0.75, 0.5]]);
  ok('adjustment layer: survives save → reload (project JSON) and renders the same', reload.type === 'adjust' && Math.abs(reload.b + 0.7) < 1e-6 && Math.abs(dark2[0][0] - dark[0][0]) < 6 && Math.abs(dark2[1][2] - dark[1][2]) < 6, `${JSON.stringify(reload)} · ${JSON.stringify(dark2)}`);
  // 효과 켜기: 왼쪽 위 줌 블러 같은 구조효과 대신 'mirror'(오른쪽 반을 왼쪽 반의 거울상으로) → 오른쪽 파랑이 빨강으로 바뀐다
  await S((id) => {
    const st = window.__hanra.useEditor.getState();
    st.updateClip(id, { adjust: { ...st.find(id).clip.adjust, brightness: 0 }, effects: [{ type: 'mirror', intensity: 1 }] }, false);
    st.setTime(0.5 + Math.random() * 0.01);
  }, layerId);
  const mir = await pix([[0.25, 0.5], [0.75, 0.5]]);
  ok('adjustment layer: effects apply to the whole composite (mirror → right half becomes the red left half)', mir[1][0] > 150 && mir[1][2] < 80, JSON.stringify(mir));
  // 효과·필터 탭의 「조정 레이어 추가」 버튼이 실제로 레이어를 올린다
  await S(() => { const st = window.__hanra.useEditor.getState(); st.select([]); st.setTime(2.2); });
  const nBefore = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'adjust').length);
  const addViaTab = async (tab) => {
    await win.click(`button.tab[title="${tab}"]`);
    await win.locator('button:has-text("조정 레이어 추가")').first().click();
  };
  await addViaTab('효과');
  await S(() => { const st = window.__hanra.useEditor.getState(); st.select([]); st.setTime(2.6); });
  const nMid = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'adjust').length);
  await addViaTab('필터');
  const nAfter = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'adjust').length);
  ok('UI: 「조정 레이어 추가」 button in the effects and filters tabs adds a layer each', nMid === nBefore + 1 && nAfter === nBefore + 2, `${nBefore} → ${nMid} → ${nAfter}`);
}

// =====================================================================================
// 4) 스마트 제안: 어두운 화면 → 평균 밝기를 목표 쪽으로, 화이트밸런스, 소리 크기·잡음·흔들림
// =====================================================================================
if (want('smart')) {
  const r = await S(() => {
    const T = window.__t, sg = window.__hanra.smartSuggest;
    const W = 640, H = 360;
    let seed = 3;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const tex = Array.from({ length: 40 * 23 }, () => rnd());
    const scene = (x, y) => 0.25 + 0.75 * (tex[Math.floor(y / 16) * 40 + Math.floor(x / 16)] * 0.6 + 0.4 * (x / W)); // 0.25..1 의 질감
    const run = (gain, tint = [1, 1, 1]) => {
      const src = T.make(W, H, (x, y) => { const v = scene(x, y) * gain * 255; return [Math.min(255, v * tint[0]), Math.min(255, v * tint[1]), Math.min(255, v * tint[2])]; });
      const stats = sg.statsFromCanvas(src, W, H);
      const sug = sg.suggestColor(stats);
      const before = T.render(src);
      const after = T.render(src, {}, sug.adjust);
      const wbOnly = T.render(src, {}, { temperature: sug.adjust.temperature ?? 0, tint: sug.adjust.tint ?? 0 }); // 화이트밸런스 항목만(대비가 채널 차이를 키우는 것과 분리)
      return { stats, adjust: sug.adjust, notes: sug.notes, m0: T.meanY(before) / 255, m1: T.meanY(after) / 255, before, after, wbOnly };
    };
    const dark = run(0.2), bright = run(1.45), ok0 = run(0.85);
    const blue = run(0.8, [0.7, 0.95, 1.2]);
    const mb = (d, W) => T.mean(d, W, 0, 0, W, 360);
    const b0 = mb(blue.before, W), b1 = mb(blue.wbOnly, W);
    return {
      target: sg.TARGET_Y,
      dark: { m0: dark.m0, m1: dark.m1, adj: dark.adjust }, bright: { m0: bright.m0, m1: bright.m1, adj: bright.adjust },
      good: { m0: ok0.m0, m1: ok0.m1, adj: ok0.adjust },
      blue: { rb0: b0[2] / b0[0], rb1: b1[2] / b1[0], adj: blue.adjust },
    };
  });
  ok('smart suggest: darkened image → mean brightness moves up toward the target', r.dark.m1 > r.dark.m0 + 0.15 && Math.abs(r.dark.m1 - r.target) < Math.abs(r.dark.m0 - r.target) * 0.5, `${r.dark.m0.toFixed(2)} → ${r.dark.m1.toFixed(2)} (target ${r.target}) · ${JSON.stringify(r.dark.adj)}`);
  ok('smart suggest: overexposed image → brightness lowered toward the target', r.bright.m1 < r.bright.m0 - 0.05 && Math.abs(r.bright.m1 - r.target) < Math.abs(r.bright.m0 - r.target), `${r.bright.m0.toFixed(2)} → ${r.bright.m1.toFixed(2)} · ${JSON.stringify(r.bright.adj)}`);
  ok('smart suggest: already-fine image gets (almost) no exposure change', !r.good.adj.brightness && Math.abs(r.good.m1 - r.good.m0) < 0.06, `${r.good.m0.toFixed(2)} → ${r.good.m1.toFixed(2)} · ${JSON.stringify(r.good.adj)}`);
  ok('smart suggest: blue-cast image → warmer temperature suggested; applying it lowers the B/R ratio toward 1', r.blue.adj.temperature > 0.1 && Math.abs(r.blue.rb1 - 1) < Math.abs(r.blue.rb0 - 1), `B/R ${r.blue.rb0.toFixed(2)} → ${r.blue.rb1.toFixed(2)} · temp ${r.blue.adj.temperature}`);

  // 끝에서 끝까지: 어두운 사진 클립을 가져와 분석 → 제안 목록 → 체크한 것 적용(한 번에) → 화면이 밝아짐 · 실행 취소 한 번에 되돌림
  await fresh('1:1');
  const darkPng = join(out, 'c2_dark.png');
  await S(async (path) => {
    const T = window.__t;
    let seed = 11;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const c = T.make(400, 400, (x, y) => { const v = (0.04 + 0.16 * (((x >> 4) + (y >> 4)) % 3 === 0 ? 1 : 0.4) + 0.03 * rnd()) * 255; return [v, v * 1.05, v * 1.1]; });
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    const p = await window.api.saveBuffer('c2_dark.png', buf);
    const h = window.__hanra;
    const [id] = await h.importPaths([p]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    h.useEditor.getState().updateClip(cid, { fit: 'cover' }, false);
    h.useEditor.getState().select([cid]);
    h.useEditor.getState().setTime(0.5);
  }, darkPng);
  const px0 = await pix([[0.3, 0.3], [0.7, 0.7], [0.5, 0.5]]);
  const sugg = await S(async () => {
    const h = window.__hanra, st = h.useEditor.getState();
    const clip = st.project.tracks.flatMap((t) => t.clips).find((c) => c.type === 'media');
    const a = await h.smartSuggest.analyzeClip(clip);
    return { n: a.items.length, kinds: a.items.map((i) => i.kind), color: a.items.find((i) => i.kind === 'color') };
  });
  ok('smart suggest: analysing a clip returns a colour suggestion with checkboxes (default on)', sugg.color && sugg.color.checked && sugg.color.adjust.brightness > 0.3, JSON.stringify(sugg.color?.adjust));
  // 대화상자: 이 클립 → 목록 → 적용
  await S(() => window.__hanra.smartSuggest.useSmart.getState().setOpen(true, 'clip'));
  await win.waitForSelector('.smart-item', { timeout: 20000 });
  const itemsShown = await win.locator('.smart-item').count();
  await win.click('.modal.smart button.primary');
  await win.waitForTimeout(400);
  const px1 = await pix([[0.3, 0.3], [0.7, 0.7], [0.5, 0.5]]);
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const avg0 = px0.reduce((s, c) => s + lum(c), 0) / 3, avg1 = px1.reduce((s, c) => s + lum(c), 0) / 3;
  ok('smart suggest dialog: checked items applied in one go → preview brightness rises', itemsShown >= 1 && avg1 > avg0 + 40, `${itemsShown} item(s) · preview luma ${avg0.toFixed(0)} → ${avg1.toFixed(0)}`);
  await S(() => window.__hanra.useEditor.getState().undo());
  const px2 = await pix([[0.3, 0.3], [0.7, 0.7], [0.5, 0.5]]);
  const avg2 = px2.reduce((s, c) => s + lum(c), 0) / 3;
  ok('smart suggest: a single undo reverts all applied suggestions', Math.abs(avg2 - avg0) < 3, `${avg0.toFixed(0)} → ${avg1.toFixed(0)} → undo ${avg2.toFixed(0)}`);
  // 체크를 끄면 적용되지 않는다
  const skipped = await S(async () => {
    const h = window.__hanra, st = h.useEditor.getState();
    const clip = st.project.tracks.flatMap((t) => t.clips).find((c) => c.type === 'media');
    const a = await h.smartSuggest.analyzeClip(clip);
    a.items.forEach((i) => (i.checked = false));
    await h.smartSuggest.applySuggestions(a.items);
    return h.useEditor.getState().project.tracks.flatMap((t) => t.clips).find((c) => c.type === 'media').adjust.brightness;
  });
  ok('smart suggest: unchecked items are not applied', !skipped, `brightness ${skipped}`);
}

// =====================================================================================
// 5) 소리·흔들림 제안(실제 영상·소리 파일)
// =====================================================================================
if (want('audio')) {
  const shake = await S(async ({ shaky, steady }) => {
    const a = await window.api.shakeScore(shaky, 0, 4);
    const b = await window.api.shakeScore(steady, 0, 4);
    return { shaky: a, steady: b };
  }, { shaky, steady });
  ok('shake score: shaky footage scores ≥ 4× the steady footage', shake.shaky.score > 0.012 && shake.shaky.score > shake.steady.score * 4, `shaky ${shake.shaky.score.toFixed(4)} · steady ${shake.steady.score.toFixed(4)} (${shake.shaky.frames} frames)`);
  const items = {};
  for (const [nm, path] of [['shaky', shaky], ['steady', steady], ['quiet', quiet], ['noisy', noisyAud], ['good', goodAud]]) {
    await fresh('16:9');
    items[nm] = await S(async (p) => {
      const h = window.__hanra;
      await h.importPaths([p], true);
      const st = h.useEditor.getState();
      const clip = st.project.tracks.find((t) => t.role === 'main').clips[0];
      const a = await h.smartSuggest.analyzeClip(clip);
      return a.items.map((i) => ({ kind: i.kind, detail: i.detail, volume: i.volume, checked: i.checked }));
    }, path);
  }
  const kinds = (nm) => items[nm].map((i) => i.kind);
  ok('smart suggest (video): shaky clip → 「흔들림 보정」 offered (off by default), steady clip → not', kinds('shaky').includes('stabilize') && items.shaky.find((i) => i.kind === 'stabilize').checked === false && !kinds('steady').includes('stabilize'), `shaky ${kinds('shaky')} · steady ${kinds('steady')}`);
  const qv = items.quiet.find((i) => i.kind === 'volume');
  ok('smart suggest (sound): quiet clip → volume raised toward −16 LUFS; well-levelled clip → no volume suggestion', qv && qv.volume > 1.3 && !kinds('good').includes('volume'), `quiet: ${qv?.detail} · good: ${kinds('good')}`);
  ok('smart suggest (sound): high noise floor → 「잡음 제거」 offered; clean clip → not', kinds('noisy').includes('denoise') && !kinds('good').includes('denoise') && !kinds('quiet').includes('denoise'), `noisy ${kinds('noisy')} · good ${kinds('good')} · quiet ${kinds('quiet')}`);
  // 적용: 볼륨·잡음 제거가 클립에 들어간다
  await fresh('16:9');
  const applied = await S(async (p) => {
    const h = window.__hanra;
    await h.importPaths([p], true);
    const st = h.useEditor.getState();
    const clip = st.project.tracks.find((t) => t.role === 'main').clips[0];
    const a = await h.smartSuggest.analyzeClip(clip);
    await h.smartSuggest.applySuggestions(a.items.filter((i) => i.kind !== 'stabilize'));
    const c = h.useEditor.getState().project.tracks.find((t) => t.role === 'main').clips[0];
    return { volume: c.volume, denoised: !!c.denoised, fx: c.audioFx };
  }, noisyAud);
  ok('smart suggest (sound): applying denoise attaches the cleaned audio to the clip', applied.denoised && applied.fx === '잡음 제거', JSON.stringify(applied));
}

// =====================================================================================
// 6) LUT 내보내기: 굽고(.cube 33³) 다시 적용하면 원래 보정과 거의 같다
// =====================================================================================
if (want('lut')) {
  const lutPath = join(out, 'c2_look.cube');
  const r = await S(async () => {
    const T = window.__t, h = window.__hanra;
    const W = 480, H = 270;
    // 부드럽게 변하는 알록달록한 장면: 가로는 색상, 세로는 밝기
    const hsl = (hh, s, l) => { const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + hh / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0) * 255, f(8) * 255, f(4) * 255]; };
    const src = T.make(W, H, (x, y) => hsl((x / W) * 340, 0.35 + 0.5 * (x / W), 0.1 + 0.8 * (y / H)));
    // 점 단위 항목만 섞은 복잡한 보정: 컬러 휠 + HSL + 곡선 + 필터 + 밝기/대비/채도/색온도/색조/페이드 + 블랙/화이트/색 부스트/역광/브릴리언스/피부톤 보호
    const grade = { hsl: { red: { h: 0.2, s: 0.3, l: 0 }, blue: { h: -0.3, s: -0.2, l: 0.1 } }, curves: { all: [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0.04], [1, 0.95]] }, wheels: { lift: [0.1, 0, -0.1], gamma: [0.05, 0, 0.1], gain: [0.1, 0, -0.2] }, lutAmount: 1 };
    const adjust = { ...T.ZERO, brightness: 0.1, contrast: 0.2, saturation: 0.25, temperature: 0.2, tint: -0.1, fade: 0.08, blacks: -0.25, whites: 0.2, vibrance: 0.3, backlight: 0.3, brilliance: 0.3, skinProtect: 0.6 };
    const clip = { filter: 'warm', filterAmount: 0.8, adjust, grade }; // 따뜻하게(색온도+밝기). 비네팅·그레인이 든 필터는 이웃 화소를 봐서 LUT 에 못 담는다
    const A = T.render(src, clip);
    const plain = T.render(src);
    const cube = await h.lutExport.lutTextOf({ ...clip, name: 'c2 look' }, 'c2 look');
    const lines = cube.split('\n');
    const dataLines = lines.filter((l) => /^[-\d.]/.test(l)).length;
    const bytes = new TextEncoder().encode(cube);
    const path = await window.api.saveBuffer('c2_look.cube', bytes);
    await h.gradeEngine.preloadLuts([path]);
    const B = T.render(src, { grade: { hsl: {}, curves: { all: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }, wheels: { lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0] }, lut: path, lutAmount: 1 } });
    // 같은 장면에 보정 없이 → 굽기가 실제로 무언가를 바꿨는지
    const diffs = [];
    for (let i = 0; i < A.length; i += 4) diffs.push(Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])));
    diffs.sort((a, b) => a - b);
    return {
      header: lines.slice(0, 4), dataLines, madAB: T.mad(A, B), madAP: T.mad(A, plain), madBP: T.mad(B, plain), p99: diffs[Math.floor(diffs.length * 0.99)], max: diffs[diffs.length - 1], path,
      parse: (() => { try { return h.gradeEngine.parseCube(cube).size; } catch (e) { return String(e); } })(),
    };
  });
  ok('LUT export: valid .cube (33×33×33 = 35937 rows, parses back as size 33)', r.header[1] === 'LUT_3D_SIZE 33' && r.dataLines === 35937 && r.parse === 33, `${r.header[1]} · ${r.dataLines} rows · parse ${r.parse}`);
  ok('LUT export: the correction really changes the picture (diff from uncorrected ≥ 15)', r.madAP > 15, `mean |Δ| original vs corrected = ${r.madAP.toFixed(1)}`);
  ok('LUT export: re-applying the .cube ≈ the original correction (mean |Δ| ≤ 2.5, 99% of pixels within 8)', r.madAB <= 2.5 && r.p99 <= 8, `mean |Δ| ${r.madAB.toFixed(2)} · p99 ${r.p99} · max ${r.max} (corrected-vs-plain ${r.madAP.toFixed(1)})`);
}

// =====================================================================================
// 7) 미리보기 = 내보내기: 같은 합성기 — 새 항목을 켠 프레임을 실제로 내보내 비교
// =====================================================================================
if (want('export')) {
  await fresh('1:1');
  const png = join(out, 'c2_exp.png');
  const tmp = join(out, 'c2_exp.mp4');
  const info = await S(async ({ base, png, tmp }) => {
    const h = window.__hanra;
    const [id] = await h.importPaths([base]);
    const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
    // 조정 레이어도 같이 건다: 내보내기에서도 아래 화면 전체가 보정돼야 한다
    h.useEditor.getState().updateClip(cid, { fit: 'cover', adjust: { brightness: 0, contrast: 0, saturation: 0.4, temperature: 0, tint: 0, vignette: 0, grain: 0, sharpen: 0, fade: 0, dehaze: 0.5, clarity: 0.6, blacks: -0.3, whites: 0.2, brilliance: 0.3, vibrance: 0.4, backlight: 0.3, soften: 0, detail: 0.4, skinProtect: 0.5 } }, false);
    const lid = h.adjustLayer.addAdjustLayer({ start: 0, duration: 3 });
    h.useEditor.getState().updateClip(lid, { filter: 'cinema', filterAmount: 0.7 }, false);
    h.useEditor.getState().select([]);
    h.useEditor.getState().setTime(0.5);
    await new Promise((r) => setTimeout(r, 600));
    const c = document.querySelector('.stage canvas');
    const pv = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const pts = [];
    for (let j = 1; j <= 8; j++) for (let i = 1; i <= 8; i++) pts.push([Math.round((i / 9) * (c.width - 1)), Math.round((j / 9) * (c.height - 1))]);
    const prev = pts.map(([x, y]) => [pv[(y * c.width + x) * 4], pv[(y * c.width + x) * 4 + 1], pv[(y * c.width + x) * 4 + 2]]);
    await h.exportProject(h.useEditor.getState().project, { path: tmp, width: c.width, height: c.height, fps: 30, bitrate: 80e6, loudnorm: false, range: { a: 0.5, b: 0.5 + 2 / 30 } }, () => {}, new AbortController().signal);
    await window.api.exportStill(tmp, png);
    return { pts, prev, w: c.width, h: c.height };
  }, { base, png, tmp });
  // 내보낸 프레임에서 같은 점들을 읽는다
  const raw = execFileSync(FF, ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  let tot = 0, mx = 0;
  info.pts.forEach(([x, y], i) => {
    const o = (y * info.w + x) * 3;
    for (let c = 0; c < 3; c++) { const d = Math.abs(raw[o + c] - info.prev[i][c]); tot += d; mx = Math.max(mx, d); }
  });
  const mean = tot / (info.pts.length * 3);
  // 같은 장면을 보정 없이 그렸을 때와의 차이(= 보정이 실제로 화면을 바꿨는지)
  const plainDiff = await S(async () => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const before = JSON.stringify(st.project);
    const c0 = document.querySelector('.stage canvas').getContext('2d').getImageData(0, 0, 1080, 1080).data;
    st.commit((p) => { for (const t of p.tracks) t.clips = t.clips.filter((x) => x.type !== 'adjust'); for (const t of p.tracks) for (const x of t.clips) if (x.type === 'media') x.adjust = Object.fromEntries(Object.keys(x.adjust).map((k) => [k, 0])); });
    st.setTime(0.5 + Math.random() * 0.01);
    await new Promise((r) => setTimeout(r, 600));
    const c1 = document.querySelector('.stage canvas').getContext('2d').getImageData(0, 0, 1080, 1080).data;
    let s = 0;
    for (let i = 0; i < c0.length; i += 4 * 97) s += Math.abs(c0[i] - c1[i]) + Math.abs(c0[i + 1] - c1[i + 1]) + Math.abs(c0[i + 2] - c1[i + 2]);
    void before;
    return s / (c0.length / (4 * 97) * 3);
  });
  ok('export = preview: new adjustments + adjustment layer exported frame matches the preview (mean |Δ| ≤ 7 over 64 points, after H.264)', mean <= 7, `mean ${mean.toFixed(2)} · max ${mx} · (uncorrected differs by ${plainDiff.toFixed(1)})`);
  ok('export = preview: the correction is clearly visible (≥ 6 away from the uncorrected render)', plainDiff >= 6, `${plainDiff.toFixed(1)}`);
}

ok('no renderer errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const fail = results.filter((r) => !r.pass);
console.log(`\n${results.length - fail.length}/${results.length} passed`);
process.exit(fail.length ? 1 : 0);
