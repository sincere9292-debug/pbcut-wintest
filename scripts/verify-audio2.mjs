// 오디오 2차 검증: 캡컷 9.8 음향 + 프로 편집기 수준 오디오(효과 랙·믹서·음량 기준·벨로시티).
// 정답을 아는 사인파·잡음으로 「소리가 실제로 바뀌는가」를 수치로 잰다(FFT·RMS·피크·LUFS). 음성 검사(안 틀림)만이 아니라 양성 검사(바뀜)다.
// 내보내기 음량은 앱과 별개인 ffmpeg(loudnorm 측정)로 잰다.
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const media = join(root, 'test-media');
const fx = join(media, 'audio2');
const out = join(media, 'out');
mkdirSync(fx, { recursive: true });
mkdirSync(out, { recursive: true });
const FF = vbin('ffmpeg');
const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

// ---------- 정답을 아는 재료 ----------
const mk = (name, expr, d, ch = 2) => {
  const f = join(fx, name);
  if (!existsSync(f)) ff('-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=${d}`, '-ac', String(ch), f);
  return f;
};
const noise = join(fx, 'noise.wav');
if (!existsSync(noise)) ff('-f', 'lavfi', '-i', 'anoisesrc=d=4:c=white:r=48000:a=0.2:seed=7', '-ac', '2', noise);
const sine1k = mk('sine1k.wav', '0.3*sin(2*PI*1000*t)', 3);
const sine440 = mk('sine440.wav', '0.3*sin(2*PI*440*t)', 3);
// 작은 소리(바닥 잡음) 위에 큰 소리가 짧게 튀는 신호: 피크-평균 차가 크다
const bursty = mk('bursty.wav', '0.03*sin(2*PI*220*t)+if(lt(mod(t,0.5),0.04),0.8*sin(2*PI*1000*t),0)', 4);
// 1.5초까지 크게(-6dB) 그다음 작게(-40dB)
const loudQuiet = mk('loudquiet.wav', 'sin(2*PI*440*t)*if(lt(t,1.5),0.5,0.005)', 3);
// 0~1.0 소리, 1.0~2.0 무음, 2.0~2.5 소리: 길이·위치 유지 확인
const twoBursts = mk('twobursts.wav', 'if(lt(t,1.0),0.4*sin(2*PI*440*t),if(between(t,2.0,2.5),0.4*sin(2*PI*440*t),0))', 3.5);
// 0.3초 짧은 소리 뒤 무음: 리버브·딜레이 꼬리
const burst = mk('burst.wav', 'if(lt(t,0.3),0.5*sin(2*PI*500*t),0)', 4);
// 왼쪽 440 · 오른쪽 880
const lr = join(fx, 'lr.wav');
if (!existsSync(lr)) ff('-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)|0.3*sin(2*PI*880*t)':s=48000:d=3", lr);
// 천천히 커졌다 작아지는 소리(컴프레서가 다이내믹을 줄이는지 보는 용)
const swell = mk('swell.wav', '0.9*sin(2*PI*300*t)*(0.04+0.96*pow(abs(sin(2*PI*1.2*t)),2))', 4);
const hot = mk('hot.wav', '0.95*sin(2*PI*300*t)*(0.4+0.6*abs(sin(2*PI*1.3*t)))', 3);
const click = join(fx, 'click120.wav');
if (!existsSync(click)) ff('-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.03),sin(2*PI*1000*t)*0.9,0)':s=48000:d=12", '-ac', '2', click);
const gray = join(fx, 'gray.mp4');
if (!existsSync(gray)) ff('-f', 'lavfi', '-i', 'color=c=0x606060:s=640x360:d=6:r=30', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', gray);
const pattern = join(fx, 'pattern.mp4');
if (!existsSync(pattern)) ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=6:r=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', pattern);
const talk = join(media, 'talk_landscape.mp4');

// ---------- 신호 분석(노드 쪽) ----------
const fftMag = (x) => {
  const N = x.length;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  const m = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) m[i] = re[i] * re[i] + im[i] * im[i];
  return m;
};
const SR = 48000;
const seg = (x, a, b) => Float64Array.from(x.slice(Math.round(a * SR), Math.round(b * SR)));
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, x.length));
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const db = (v) => 20 * Math.log10(Math.max(1e-9, v));
/** 구간 [f0,f1] Hz 의 파워(dB) — 2^16 샘플 구간 */
const band = (x, a, f0, f1) => {
  const N = 1 << 16;
  const m = fftMag(seg(x, a, a + N / SR));
  let p = 0;
  for (let i = Math.floor((f0 * N) / SR); i <= Math.ceil((f1 * N) / SR); i++) p += m[i];
  return 10 * Math.log10(Math.max(1e-12, p));
};
const domFreq = (x, a) => {
  const N = 1 << 16;
  const m = fftMag(seg(x, a, a + N / SR));
  let bi = 1;
  for (let i = 1; i < m.length; i++) if (m[i] > m[bi]) bi = i;
  return (bi * SR) / N;
};
const crest = (x) => db(peak(x)) - db(rms(x));

// ---------- 앱 ----------
const app = await electron.launch(launchOpts({ env: { ...process.env, ELECTRON_RENDERER_URL: '' } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app', { timeout: 20000 });
await win.setViewportSize({ width: 1600, height: 1000 }).catch(() => {});
const S = (fn, arg) => win.evaluate(fn, arg);

const ids = {};
const importAll = async (paths) => {
  const got = await S((p) => window.__hanra.importPaths(p, false), paths);
  paths.forEach((p, i) => (ids[p] = got[i]));
};
await importAll([noise, sine1k, sine440, swell, bursty, loudQuiet, twoBursts, burst, lr, hot, click, gray, pattern, talk]);

/** 프로젝트를 비우고 클립을 놓은 뒤 오프라인 믹스(내보내기와 같은 renderMix)로 렌더 */
const render = (clips, dur, trackOpts = {}) =>
  S(
    async ({ clips, dur, trackOpts, ids }) => {
      const h = window.__hanra;
      const st = h.useEditor.getState();
      st.commit((p) => {
        for (const t of p.tracks) {
          t.clips = [];
          t.muted = false;
          delete t.volume;
          delete t.pan;
          delete t.solo;
        }
        p.markers = [];
        p.ducking = { enabled: false, amount: 0.7, attack: 0.25, release: 0.6 };
        p.magnet = false;
      });
      for (const c of clips) {
        const tr = h.useEditor.getState().project.tracks.find((t) => t.role === (c.track ?? 'voice'));
        const cid = h.useEditor.getState().placeMedia(ids[c.file], { trackId: tr.id, start: c.start ?? 0 });
        const afx = (c.fx ?? []).map((f) => {
          const x = h.audiofx.newFx(f.type, f.preset);
          return { ...x, p: { ...x.p, ...(f.p ?? {}) }, on: f.on !== false };
        });
        h.useEditor.getState().updateClip(cid, { ...(afx.length ? { afx } : {}), ...(c.patch ?? {}) }, false);
      }
      for (const [role, patch] of Object.entries(trackOpts)) {
        const t = h.useEditor.getState().project.tracks.find((x) => x.role === role);
        h.useEditor.getState().commit((p) => Object.assign(p.tracks.find((x) => x.id === t.id), patch));
      }
      const buf = await h.audiomix.renderMix(h.useEditor.getState().project, dur, 48000);
      return { L: Array.from(buf.getChannelData(0)), R: Array.from(buf.getChannelData(1)) };
    },
    { clips: clips.map((c) => ({ ...c, file: c.file })), dur, trackOpts, ids },
  );
const clean = () =>
  S(() => {
    const h = window.__hanra;
    h.useEditor.getState().commit((p) => {
      for (const t of p.tracks) {
        t.clips = [];
        t.muted = false;
        delete t.volume;
        delete t.pan;
        delete t.solo;
      }
      p.markers = [];
      p.ducking = { enabled: false, amount: 0.7, attack: 0.25, release: 0.6 };
    });
    h.useEditor.getState().setPlaying(false);
  });
const F = (file, fxs, extra = {}) => ({ file, fx: fxs, ...extra });

// ==================== 1) 이퀄라이저 ====================
{
  const base = await render([F(noise, [])], 3.5);
  // 10밴드: 1kHz 대역 +12dB
  const eq = await render([F(noise, [{ type: 'eq10', p: { b5: 12 } }])], 3.5);
  const d1k = band(eq.L, 0.5, 850, 1180) - band(base.L, 0.5, 850, 1180);
  const d250 = band(eq.L, 0.5, 200, 300) - band(base.L, 0.5, 200, 300);
  const d6k = band(eq.L, 0.5, 5500, 7500) - band(base.L, 0.5, 5500, 7500);
  ok('EQ10: 1kHz +12dB 올리면 그 대역이 8~14dB 커진다', d1k > 8 && d1k < 14, `Δ1k=${d1k.toFixed(1)}dB`);
  ok('EQ10: 먼 대역(250Hz·6kHz)은 거의 그대로(±1.5dB)', Math.abs(d250) < 1.5 && Math.abs(d6k) < 1.5, `Δ250=${d250.toFixed(1)} Δ6k=${d6k.toFixed(1)}`);
  // 3밴드: 고음 -12dB, 저음 +9dB
  const e3 = await render([F(noise, [{ type: 'eq3', p: { hi: -12, lo: 9 } }])], 3.5);
  const dHi = band(e3.L, 0.5, 8000, 12000) - band(base.L, 0.5, 8000, 12000);
  const dLo = band(e3.L, 0.5, 60, 120) - band(base.L, 0.5, 60, 120);
  const dMid = band(e3.L, 0.5, 700, 1000) - band(base.L, 0.5, 700, 1000);
  ok('EQ3: 고음 -12dB → 8~12kHz 가 8dB 이상 작아진다', dHi < -8, `Δhi=${dHi.toFixed(1)}`);
  ok('EQ3: 저음 +9dB → 60~120Hz 가 6dB 이상 커진다', dLo > 6, `Δlo=${dLo.toFixed(1)}`);
  ok('EQ3: 중음(0dB)은 거의 그대로(±2dB)', Math.abs(dMid) < 2, `Δmid=${dMid.toFixed(1)}`);
  // 프리셋 「전화」: 저음·고음이 확 줄고 중음대는 남는다
  const ph = await render([F(noise, [{ type: 'eq3', preset: '전화' }])], 3.5);
  const pLo = band(ph.L, 0.5, 50, 150) - band(base.L, 0.5, 50, 150);
  const pHi = band(ph.L, 0.5, 8000, 12000) - band(base.L, 0.5, 8000, 12000);
  const pMid = band(ph.L, 0.5, 1000, 2000) - band(base.L, 0.5, 1000, 2000);
  ok('EQ 프리셋 「전화」: 저음 -15dB 이상·고음 -15dB 이상 줄고 중음대는 유지', pLo < -15 && pHi < -15 && pMid > -3, `저${pLo.toFixed(1)} 고${pHi.toFixed(1)} 중${pMid.toFixed(1)}`);
  const vc = await render([F(noise, [{ type: 'eq10', preset: '저음 강조' }])], 3.5);
  ok('EQ 프리셋 「저음 강조」: 저음이 커지고 고음은 그대로', band(vc.L, 0.5, 60, 130) - band(base.L, 0.5, 60, 130) > 5 && Math.abs(band(vc.L, 0.5, 5000, 8000) - band(base.L, 0.5, 5000, 8000)) < 1.5);
  // 끄기
  const off = await render([F(noise, [{ type: 'eq10', p: { b5: 12 }, on: false }])], 3.5);
  ok('효과를 끄면 원래 소리와 같다(RMS 차 0.05dB 이내)', Math.abs(db(rms(seg(off.L, 0.5, 3)) / rms(seg(base.L, 0.5, 3)))) < 0.05);
}

// ==================== 2) 컴프레서·리미터·게이트 ====================
{
  const base = await render([F(swell, [])], 4.2);
  const comp = await render([F(swell, [{ type: 'comp', p: { thr: -40, ratio: 12, attack: 3, release: 50, knee: 4, makeup: 0 } }])], 4.2);
  const c0 = crest(seg(base.L, 0.5, 3.5));
  const c1 = crest(seg(comp.L, 0.5, 3.5));
  ok('컴프레서: 피크-평균 차(crest)가 2.5dB 이상 줄어든다', c1 < c0 - 2.5, `전 ${c0.toFixed(1)}dB → 후 ${c1.toFixed(1)}dB`);
  const mk = await render([F(swell, [{ type: 'comp', p: { thr: -40, ratio: 12, attack: 3, release: 50, knee: 4, makeup: 12 } }])], 4.2);
  ok('컴프레서: 보정 음량(makeup)이 실제로 소리를 키운다', rms(seg(mk.L, 0.5, 3.5)) > rms(seg(comp.L, 0.5, 3.5)) * 2.5);

  const lim = await render([F(hot, [{ type: 'limiter', p: { ceil: -12, release: 80 } }])], 3.2);
  const hotBase = await render([F(hot, [])], 3.2);
  ok('리미터: 천장 -12dB 를 넘지 않는다(원래 피크는 -6dB 보다 큼)', db(peak(seg(lim.L, 0.1, 3))) < -11.5 && db(peak(seg(hotBase.L, 0.1, 3))) > -6, `전 ${db(peak(seg(hotBase.L, 0.1, 3))).toFixed(2)} → 후 ${db(peak(seg(lim.L, 0.1, 3))).toFixed(2)}dBFS`);
  // 순서: 컴프(+보정) 뒤 리미터는 천장을 지키고, 리미터 뒤 컴프(+보정)는 천장을 넘는다
  const a = await render([F(bursty, [{ type: 'comp', p: { thr: -30, ratio: 2, makeup: 16 } }, { type: 'limiter', p: { ceil: -6 } }])], 4.2);
  const b = await render([F(bursty, [{ type: 'limiter', p: { ceil: -6 } }, { type: 'comp', p: { thr: -30, ratio: 2, makeup: 16 } }])], 4.2);
  ok('효과 순서가 소리를 바꾼다(컴프→리미터는 -6dB 이하, 리미터→컴프는 초과)', db(peak(seg(a.L, 0.5, 3.8))) < -5.5 && db(peak(seg(b.L, 0.5, 3.8))) > -3, `A=${db(peak(seg(a.L, 0.5, 3.8))).toFixed(1)} B=${db(peak(seg(b.L, 0.5, 3.8))).toFixed(1)}`);

  const g0 = await render([F(loudQuiet, [])], 3.2);
  const g1 = await render([F(loudQuiet, [{ type: 'gate', p: { thr: -30, range: 60, attack: 2, hold: 40, release: 60 } }])], 3.2);
  const q0 = rms(seg(g0.L, 2, 2.9)), q1 = rms(seg(g1.L, 2, 2.9));
  const l0 = rms(seg(g0.L, 0.3, 1.3)), l1 = rms(seg(g1.L, 0.3, 1.3));
  ok('노이즈 게이트: 작은 소리 구간이 20dB 이상 줄어든다', db(q1 / q0) < -20, `Δ=${db(q1 / q0).toFixed(1)}dB`);
  ok('노이즈 게이트: 큰 소리 구간은 거의 그대로(±1dB)', Math.abs(db(l1 / l0)) < 1, `Δ=${db(l1 / l0).toFixed(2)}dB`);
}

// ==================== 3) 피치 ====================
{
  const base = await render([F(sine440, [])], 3.2);
  const up = await render([F(sine440, [{ type: 'pitch', p: { semi: 12 } }])], 3.2);
  const dn = await render([F(sine440, [{ type: 'pitch', p: { semi: -12 } }])], 3.2);
  const f0 = domFreq(base.L, 0.5), f1 = domFreq(up.L, 0.5), f2 = domFreq(dn.L, 0.5);
  ok('피치 +12: 기본 주파수가 2배(440→880Hz ±3%)', Math.abs(f1 / f0 - 2) < 0.06, `${f0.toFixed(1)}→${f1.toFixed(1)}Hz`);
  ok('피치 -12: 기본 주파수가 절반(440→220Hz ±3%)', Math.abs(f2 / f0 - 0.5) < 0.03, `${f0.toFixed(1)}→${f2.toFixed(1)}Hz`);
  // 길이 유지: 소리 시작·끝 시각이 그대로(±60ms, 효과 지연 약 20ms)
  const tb = await render([F(twoBursts, [{ type: 'pitch', p: { semi: 7 } }])], 3.5);
  const env = (x) => {
    const w = Math.round(0.01 * SR);
    const e = [];
    for (let i = 0; i + w <= x.length; i += w) e.push(rms(x.slice(i, i + w)));
    return e;
  };
  const e = env(tb.L);
  const on = e.map((v) => v > 0.05);
  const first = on.indexOf(true) * 0.01;
  const gapStart = on.indexOf(false, on.indexOf(true)) * 0.01;
  const second = on.indexOf(true, Math.round(1.5 / 0.01)) * 0.01;
  const secondEnd = on.indexOf(false, Math.round(second / 0.01)) * 0.01;
  ok('피치: 길이·위치 유지(소리 시작 0·끝 1.0·다시 2.0~2.5초, ±70ms)', first < 0.07 && Math.abs(gapStart - 1.0) < 0.07 && Math.abs(second - 2.0) < 0.07 && Math.abs(secondEnd - 2.5) < 0.07, `${first.toFixed(2)} ${gapStart.toFixed(2)} ${second.toFixed(2)} ${secondEnd.toFixed(2)}`);
  ok('피치: 소리가 사라지지 않는다(RMS 원래의 60% 이상)', rms(seg(up.L, 0.5, 2.5)) > 0.6 * rms(seg(base.L, 0.5, 2.5)));
}

// ==================== 4) 리버브·딜레이 ====================
{
  const base = await render([F(burst, [])], 4);
  const room = await render([F(burst, [{ type: 'reverb', preset: '방' }])], 4);
  const church = await render([F(burst, [{ type: 'reverb', preset: '교회', p: { mix: 0.5 } }])], 4);
  const tail0 = rms(seg(base.L, 0.35, 0.8));
  const tailRoom = rms(seg(room.L, 0.35, 0.8));
  const tailChurch = rms(seg(church.L, 0.35, 0.8));
  const lateRoom = rms(seg(room.L, 2.0, 3.0));
  const lateChurch = rms(seg(church.L, 2.0, 3.0));
  ok('리버브: 소리가 끝난 뒤(0.35~0.8초)에도 꼬리 에너지가 남는다(-50dBFS 이상)', db(tailRoom) > -50 && db(tailChurch) > -50 && tail0 < 1e-4, `방 ${db(tailRoom).toFixed(1)} 교회 ${db(tailChurch).toFixed(1)} 원본 ${db(tail0).toFixed(1)}dB`);
  ok('리버브: 교회가 방보다 꼬리가 훨씬 길다(2~3초 에너지 10배 이상)', lateChurch > 10 * Math.max(lateRoom, 1e-6), `방 ${db(lateRoom).toFixed(1)} 교회 ${db(lateChurch).toFixed(1)}dB`);
  const dl = await render([F(burst, [{ type: 'delay', p: { time: 0.5, fb: 0.5, tone: 8000, mix: 0.5 } }])], 4);
  const echo1 = rms(seg(dl.L, 0.55, 0.75)), gapBefore = rms(seg(dl.L, 0.32, 0.48)), echo2 = rms(seg(dl.L, 1.05, 1.25));
  ok('딜레이: 0.5초 뒤에 메아리가 들리고(-30dBFS 이상) 사이는 조용, 되풀이로 한 번 더', db(echo1) > -30 && gapBefore < echo1 / 20 && echo2 > echo1 * 0.3, `1차 ${db(echo1).toFixed(1)} 사이 ${db(gapBefore).toFixed(1)} 2차 ${db(echo2).toFixed(1)}`);
}

// ==================== 5) 팬·스테레오 폭 ====================
{
  const base = await render([F(sine440, [])], 3.2);
  const left = await render([F(sine440, [{ type: 'pan', p: { pan: -1 } }])], 3.2);
  const right = await render([F(sine440, [{ type: 'pan', p: { pan: 1 } }])], 3.2);
  ok('팬 기준: 효과 없으면 L=R', Math.abs(db(rms(seg(base.L, 0.5, 2.5)) / rms(seg(base.R, 0.5, 2.5)))) < 0.1);
  ok('팬 왼쪽: R 채널이 L 보다 30dB 이상 작아진다', db(rms(seg(left.R, 0.5, 2.5)) / rms(seg(left.L, 0.5, 2.5))) < -30, `R/L=${db(rms(seg(left.R, 0.5, 2.5)) / rms(seg(left.L, 0.5, 2.5))).toFixed(1)}dB`);
  ok('팬 오른쪽: L 채널이 R 보다 30dB 이상 작아진다', db(rms(seg(right.L, 0.5, 2.5)) / rms(seg(right.R, 0.5, 2.5))) < -30);
  // 폭 0(모노): 왼쪽 440·오른쪽 880 이 양쪽에 같이 나온다
  const lrBase = await render([F(lr, [])], 3.2);
  const mono = await render([F(lr, [{ type: 'pan', p: { width: 0 } }])], 3.2);
  const lrL440 = band(lrBase.R, 0.5, 400, 480), monoR440 = band(mono.R, 0.5, 400, 480);
  ok('스테레오 폭 0: 왼쪽에만 있던 440Hz 가 오른쪽에도 나온다(기준 -60dB 바닥 → 20dB 이상 상승)', monoR440 - lrL440 > 20, `R 의 440Hz ${lrL440.toFixed(0)}→${monoR440.toFixed(0)}dB`);
  const wide = await render([F(lr, [{ type: 'pan', p: { width: 2 } }])], 3.2);
  // 폭 2: 좌' = 1.5L - 0.5R, 우' = -0.5L + 1.5R → 440Hz(L 에만 있음)는 우측에 -0.5/1.5 = -9.5dB
  const wr = band(wide.R, 0.5, 400, 480) - band(wide.L, 0.5, 400, 480);
  ok('스테레오 폭 2: 왼쪽 소리가 오른쪽에 -9.5dB(±1.5) 섞인다(수식과 일치)', Math.abs(wr + 9.54) < 1.5, `${wr.toFixed(2)}dB`);
}

// ==================== 6) 믹서(트랙 음량·팬·음소거·솔로) ====================
{
  const base = await render([F(sine440, [])], 3.2);
  const half = await render([F(sine440, [])], 3.2, { voice: { volume: 0.5 } });
  ok('믹서 트랙 음량 0.5 → -6dB(±0.3)', Math.abs(db(rms(seg(half.L, 0.5, 2.5)) / rms(seg(base.L, 0.5, 2.5))) + 6.02) < 0.3);
  const pan = await render([F(sine440, [])], 3.2, { voice: { pan: -1 } });
  ok('믹서 트랙 팬 왼쪽 → R 채널 30dB 이상 감소', db(rms(seg(pan.R, 0.5, 2.5)) / rms(seg(pan.L, 0.5, 2.5))) < -30);
  const mute = await render([F(sine440, [])], 3.2, { voice: { muted: true } });
  ok('믹서 음소거 → 무음', peak(seg(mute.L, 0.5, 2.5)) < 1e-6);
  const solo = await render([F(sine440, []), F(sine1k, [], { track: 'bgm' })], 3.2, { bgm: { solo: true } });
  ok('믹서 솔로(배경음악 트랙) → 음성 트랙 440Hz 가 사라지고 1kHz 만 남는다', band(solo.L, 0.5, 900, 1100) > band(solo.L, 0.5, 400, 480) + 40, `1k ${band(solo.L, 0.5, 900, 1100).toFixed(0)} 440 ${band(solo.L, 0.5, 400, 480).toFixed(0)}`);
}

// ==================== 7) 미리보기 = 내보내기(같은 소리) + 레벨 미터 ====================
{
  const fxs = [{ type: 'eq3', p: { mid: 6, mf: 1000 } }, { type: 'limiter', p: { ceil: -9 } }];
  const off = await render([F(sine1k, fxs)], 3.2);
  const offPeak = db(peak(seg(off.L, 0.5, 2.5)));
  const meter = await S(async () => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const pl = h.player;
    st.setTime(0);
    st.setPlaying(true);
    await new Promise((r) => setTimeout(r, 1200));
    const ctxState = pl.audio.ctx.state;
    let mp = -99, lp = -99, rp = -99;
    for (let i = 0; i < 12; i++) {
      const m = pl.audio.meters();
      mp = Math.max(mp, m.master[0].peak);
      const tr = Object.values(m.tracks);
      lp = Math.max(lp, ...tr.map((x) => x[0].peak));
      rp = Math.max(rp, ...tr.map((x) => x[1].peak));
      await new Promise((r) => setTimeout(r, 40));
    }
    st.setPlaying(false);
    await new Promise((r) => setTimeout(r, 400));
    const idle = pl.audio.meters().master[0].peak;
    return { ctxState, mp, lp, rp, idle, fxReady: pl.audio.fxReady };
  });
  ok('오디오 그래프가 켜져 있다(AudioContext running)', meter.ctxState === 'running', meter.ctxState);
  ok('레벨 미터: 마스터 피크(dBFS)가 내보내기 렌더 피크와 1.5dB 이내(같은 소리)', Math.abs(meter.mp - offPeak) < 1.5, `미리보기 ${meter.mp.toFixed(2)} / 내보내기 ${offPeak.toFixed(2)} dBFS`);
  ok('레벨 미터: 트랙 L·R 피크가 값을 가진다(-30dBFS 이상)', meter.lp > -30 && meter.rp > -30, `L ${meter.lp.toFixed(1)} R ${meter.rp.toFixed(1)}`);
  ok('레벨 미터: 멈추면 내려간다(-60dBFS 이하)', meter.idle < -60, `${meter.idle.toFixed(1)}`);
  // 미리보기에서 효과를 끄면 레벨이 달라진다(미리보기도 효과를 실제로 거친다)
  const off2 = await S(async () => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const c = st.project.tracks.flatMap((t) => t.clips).find((x) => x.afx);
    st.updateClip(c.id, { afx: c.afx.map((f) => ({ ...f, on: false })) }, false);
    st.setTime(0);
    st.setPlaying(true);
    await new Promise((r) => setTimeout(r, 1200));
    let mp = -99;
    for (let i = 0; i < 12; i++) {
      mp = Math.max(mp, h.player.audio.meters().master[0].peak);
      await new Promise((r) => setTimeout(r, 40));
    }
    st.setPlaying(false);
    return mp;
  });
  ok('미리보기: 효과를 끄면 레벨이 달라진다(켠 쪽은 리미터로 -9dB, 끄면 0.3 사인파 약 -10.5dB 에 가까워진다 → 차이 > 0.5dB 또는 EQ 효과 사라짐)', Math.abs(off2 - meter.mp) > 0.5, `켬 ${meter.mp.toFixed(2)} → 끔 ${off2.toFixed(2)}`);
  // 믹서 음소거가 미리보기에 즉시 반영
  const muted = await S(async () => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const t = st.project.tracks.find((x) => x.role === 'voice');
    st.commit((p) => void (p.tracks.find((x) => x.id === t.id).muted = true));
    st.setTime(0);
    st.setPlaying(true);
    await new Promise((r) => setTimeout(r, 1000));
    const v = h.player.audio.meters().master[0].peak;
    st.setPlaying(false);
    return v;
  });
  ok('미리보기: 트랙 음소거하면 마스터 미터가 -60dBFS 아래', muted < -60, muted.toFixed(1));
}

// ==================== 8) 음량 기준(LUFS) 내보내기 ====================
{
  // 8-a) 측정기 자체: ffmpeg(앱과 무관)의 loudnorm 측정과 비교
  const lufsOf = (file) => {
    const r = spawnSync(FF, ['-hide_banner', '-i', file, '-vn', '-af', 'loudnorm=I=-24:TP=-2:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = (r.stderr || '').match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
    return m ? +JSON.parse(m[0]).input_i : NaN;
  };
  await clean();
  const probe = await S(async (ids) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    st.commit((p) => {
      for (const t of p.tracks) t.clips = [];
    });
    const id = ids;
    const tr = h.useEditor.getState().project.tracks.find((t) => t.role === 'voice');
    h.useEditor.getState().placeMedia(id, { trackId: tr.id, start: 0 });
    const buf = await h.audiomix.renderMix(h.useEditor.getState().project, 4, 48000);
    const ours = h.loudness.bufferLufs(buf, 0, 4);
    const wav = h.audiomix.audioBufferToWav(buf, 0, 4);
    return { ours, wav: Array.from(wav) };
  }, ids[noise]);
  const probeWav = join(out, 'audio2-probe.wav');
  (await import('node:fs')).writeFileSync(probeWav, Buffer.from(probe.wav));
  const theirs = lufsOf(probeWav);
  ok('LUFS 측정기: 앱 계산이 ffmpeg 측정과 0.3 LU 이내', Math.abs(probe.ours - theirs) < 0.3, `앱 ${probe.ours.toFixed(2)} / ffmpeg ${theirs.toFixed(2)}`);

  await clean();
  // 8-b) 실제 내보내기(영상+소리, 앱의 exportProject 경로) — 기준마다 ±1 LU
  for (const target of [-23, -16, -14, -12, -18.5]) {
    const path = join(out, `audio2-loud${target}.mp4`);
    const r = await S(
      async ({ talk, path, target, id }) => {
        const h = window.__hanra;
        const st = h.useEditor.getState();
        st.setAspect('16:9');
        st.commit((p) => {
          for (const t of p.tracks) t.clips = [];
          p.markers = [];
          p.loudnorm = true;
          p.loudTarget = undefined;
          p.ducking = { enabled: false, amount: 0.7, attack: 0.25, release: 0.6 };
        });
        h.useEditor.getState().placeMedia(id, { start: 0 });
        const ac = new AbortController();
        await h.exportProject(h.useEditor.getState().project, { path, width: 480, height: 270, fps: 15, bitrate: 2e6, loudnorm: true, loudTarget: target, range: { a: 1, b: 7 } }, () => {}, ac.signal);
        return true;
      },
      { talk, path, target, id: ids[talk] },
    );
    const got = lufsOf(path);
    ok(`내보내기 음량 기준 ${target} LUFS → 실제 ${got.toFixed(2)} LUFS(±1 이내)`, r && Math.abs(got - target) <= 1, `${got.toFixed(2)}`);
  }
  // 8-c) 큰 소리(핫 신호)도 천장 -1dBTP 근처로 제한하며 -12 에 도달
  await clean();
  const hotNorm = await S(async (id) => {
    const h = window.__hanra;
    h.useEditor.getState().commit((p) => {
      for (const t of p.tracks) t.clips = [];
    });
    const tr = h.useEditor.getState().project.tracks.find((t) => t.role === 'voice');
    h.useEditor.getState().placeMedia(id, { trackId: tr.id, start: 0 });
    const buf = await h.audiomix.renderMix(h.useEditor.getState().project, 3, 48000);
    const r = h.loudness.normalizeToLufs(buf, 0, 3, -12);
    const L = r.buffer.getChannelData(0);
    let pk = 0;
    for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]));
    return { before: r.before, after: r.after, peakDb: 20 * Math.log10(pk) };
  }, ids[hot]);
  ok('음량 맞춤: 큰 신호도 -12 LUFS 에 도달하고 샘플 피크가 -1dBFS 를 넘지 않는다', Math.abs(hotNorm.after + 12) < 0.3 && hotNorm.peakDb < -1.0, `전 ${hotNorm.before.toFixed(1)} 후 ${hotNorm.after.toFixed(2)} LUFS 피크 ${hotNorm.peakDb.toFixed(2)}dBFS`);
}

// ==================== 9) 벨로시티 효과 ====================
{
  const BEATS = [1.0, 2.0, 3.0, 4.0];
  const setup = (file, extra) =>
    S(
      async ({ id, extra }) => {
        const h = window.__hanra;
        const st = h.useEditor.getState();
        st.setAspect('16:9');
        st.commit((p) => {
          for (const t of p.tracks) t.clips = [];
          p.markers = [];
        });
        const cid = h.useEditor.getState().placeMedia(id, { start: 0 });
        h.useEditor.getState().select([cid]);
        return cid;
      },
      { id: ids[file], extra },
    );
  await clean();
  // 9-a) 속도 곡선에 비트 시각의 키가 있다
  const cid = await setup(pattern);
  const r = await S(
    async ({ cid, BEATS }) => {
      const h = window.__hanra;
      const before = h.useEditor.getState().find(cid).clip;
      const dur0 = before.duration;
      const n = await h.velocityApply.applyVelocity('punch', { ids: [cid], beats: BEATS });
      const c = h.useEditor.getState().find(cid).clip;
      return { n, dur0, dur: c.duration, curve: c.speedCurve, vel: c.velocity, span0: dur0 };
    },
    { cid, BEATS },
  );
  const D = r.dur;
  const atBeat = BEATS.map((b) => {
    const x = b / D;
    const p = r.curve?.pts.find((p) => Math.abs(p.x - x) < 1e-4);
    const i = p ? r.curve.pts.indexOf(p) : -1;
    return { b, key: !!p, v: p?.v ?? 0, nb: Math.max(r.curve?.pts[i - 1]?.v ?? 0, r.curve?.pts[i + 1]?.v ?? 0) };
  });
  ok('벨로시티: 비트 4곳 모두에 속도 키가 찍힌다(속도 곡선 x=비트/길이)', r.n === 1 && atBeat.every((a) => a.key), JSON.stringify(atBeat.map((a) => [a.b, a.key])));
  ok('벨로시티: 비트 순간 속도가 이웃 키보다 크다(램프)', atBeat.every((a) => a.v > a.nb * 0.99 && a.v > 1.5), JSON.stringify(atBeat.map((a) => +a.v.toFixed(2))));
  ok('벨로시티: 클립 길이는 그대로(뒤 클립이 밀리지 않음)·효과 정보 저장', Math.abs(r.dur - r.dur0) < 1e-6 && r.vel?.preset === 'punch' && r.vel.beats.length === 4);
  const ci = await S((cid) => {
    // 속도 곡선 적분(= 평균 속도): 1 이어야 원본 구간이 그대로
    const pts = window.__hanra.useEditor.getState().find(cid).clip.speedCurve.pts;
    let sum = 0;
    for (let i = 0; i < pts.length - 1; i++) sum += ((pts[i].v + pts[i + 1].v) / 2) * (pts[i + 1].x - pts[i].x);
    return sum;
  }, cid);
  ok('벨로시티: 평균 속도 1.0(원본 구간 보존, ±3%)', Math.abs(ci - 1) < 0.03, ci.toFixed(3));

  // 9-b) 비트 마커가 있으면 그걸 쓴다(옵션 없이 호출)
  const cid2 = await setup(pattern);
  const r2 = await S(
    async (cid) => {
      const h = window.__hanra;
      h.useEditor.getState().commit((p) => void (p.markers = [{ id: 'b1', t: 1.5, color: '#fff', beat: true }, { id: 'b2', t: 3.5, color: '#fff', beat: true }]));
      const n = await h.velocityApply.applyVelocity('slowHit', { ids: [cid] });
      const c = h.useEditor.getState().find(cid).clip;
      return { n, pts: c.speedCurve.pts, beats: c.velocity.beats, dur: c.duration };
    },
    cid2,
  );
  ok('벨로시티: 기존 비트 마커(beat=true)의 시각을 그대로 쓴다', r2.n === 1 && JSON.stringify(r2.beats) === '[1.5,3.5]' && [1.5, 3.5].every((b) => r2.pts.some((p) => Math.abs(p.x - b / r2.dur) < 1e-4 && p.v < 0.6)), JSON.stringify(r2.beats));

  // 9-c) 마커가 없으면 음악에서 박자를 찾아(autoBeat) 그 시각에 건다 — 120BPM 클릭(0.5초)
  const cid3 = await setup(pattern);
  const r3 = await S(
    async ({ cid, click }) => {
      const h = window.__hanra;
      const st = h.useEditor.getState();
      const bgm = st.project.tracks.find((t) => t.role === 'bgm');
      st.placeMedia(click, { trackId: bgm.id, start: 0 });
      st.select([cid]);
      const n = await h.velocityApply.applyVelocity('blurShake', { ids: [cid] });
      const c = h.useEditor.getState().find(cid).clip;
      const mk = (h.useEditor.getState().project.markers ?? []).filter((m) => m.beat).map((m) => m.t);
      return { n, mk, beats: c.velocity?.beats ?? [], pts: c.speedCurve?.pts ?? [], dur: c.duration };
    },
    { cid: cid3, click: ids[click] },
  );
  const gaps = r3.beats.slice(1).map((b, i) => b - r3.beats[i]);
  ok('벨로시티: 마커가 없으면 음악 박자를 찾아 비트 마커를 찍고 그 시각에 키를 건다(120BPM → 간격 0.5초)', r3.n === 1 && r3.mk.length > 6 && gaps.length > 4 && gaps.every((g) => Math.abs(g - 0.5) < 0.06) && r3.beats.every((b) => r3.pts.some((p) => Math.abs(p.x - b / r3.dur) < 1e-4)), `마커 ${r3.mk.length}개 간격 ${gaps.map((g) => g.toFixed(2)).join(',')}`);

  // 9-d) 화면: 플래시(회색 영상이 비트에서 밝아진다)·블러(비트에서 선명도가 떨어진다)
  // 미리보기가 그 시각의 프레임을 다 그릴 때까지 기다린 뒤(검은 화면이 아닐 때) 읽는다
  const grab = (t, kind) =>
    S(
      async ({ t, kind }) => {
        const h = window.__hanra;
        h.useEditor.getState().setTime(t);
        const c = document.querySelector('.stage canvas');
        const g = c.getContext('2d');
        const mean = () => {
          const d = g.getImageData(0, 0, c.width, c.height).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 4 * 97) s += d[i + 1];
          return s / (d.length / (4 * 97));
        };
        for (let k = 0; k < 24; k++) {
          await new Promise((r) => setTimeout(r, 250));
          if (k >= 2 && mean() > 8) break;
        }
        await new Promise((r) => setTimeout(r, 300));
        if (kind === 'px') {
          const d = g.getImageData(Math.round(c.width * 0.4), Math.round(c.height * 0.4), 40, 40).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 4) s += d[i];
          return s / (d.length / 4);
        }
        const w = Math.round(c.width * 0.5), hh = Math.round(c.height * 0.5);
        const d = g.getImageData(Math.round(c.width * 0.25), Math.round(c.height * 0.25), w, hh).data;
        let s = 0;
        // 2차 차분(미세한 디테일): 단조로운 가장자리는 번져도 1차 차분 합이 같아 번짐을 못 잡는다
        for (let y = 0; y < hh; y++) for (let x = 1; x < w - 1; x++) s += Math.abs(d[(y * w + x + 1) * 4 + 1] - 2 * d[(y * w + x) * 4 + 1] + d[(y * w + x - 1) * 4 + 1]);
        return s / (w * hh);
      },
      { t, kind },
    );
  const PIX = (t) => grab(t, 'px');
  const gid = await setup(gray);
  await S(async ({ cid, BEATS }) => void (await window.__hanra.velocityApply.applyVelocity('flash', { ids: [cid], beats: BEATS })), { cid: gid, BEATS });
  const onBeat = await PIX(2.02), offBeat = await PIX(2.6);
  ok('벨로시티 플래시: 비트 직후 화면이 밝아진다(회색 96 → 20 이상 상승), 비트와 먼 곳은 그대로', onBeat - offBeat > 20 && Math.abs(offBeat - 96) < 6, `비트 ${onBeat.toFixed(1)} 평소 ${offBeat.toFixed(1)}`);
  const pid = await setup(pattern);
  await S(async ({ cid, BEATS }) => void (await window.__hanra.velocityApply.applyVelocity('fadeBlur', { ids: [cid], beats: BEATS })), { cid: pid, BEATS });
  const sharp = (t) => grab(t, 'sharp');
  // 같은 시각·같은 프레임에서 벨로시티 정보만 껐다 켜서 비교(속도 곡선은 그대로라 원본 프레임이 같다)
  const sBeat = await sharp(3.02);
  await S((cid) => window.__hanra.useEditor.getState().updateClip(cid, { velocity: undefined }, false), pid);
  const sFar = await sharp(3.02);
  await S((cid) => window.__hanra.useEditor.getState().updateClip(cid, { velocity: { preset: 'fadeBlur', beats: [1, 2, 3, 4] } }, false), pid);
  ok('벨로시티 블러: 비트에서 화면이 번진다(같은 프레임에서 디테일 선명도 40% 이상 감소)', sBeat < sFar * 0.6, `켬 ${sBeat.toFixed(2)} 끔 ${sFar.toFixed(2)}`);
  const cleared = await S(async (cid) => {
    const h = window.__hanra;
    h.velocityApply.clearVelocity([cid]);
    const c = h.useEditor.getState().find(cid).clip;
    return !c.velocity && !c.speedCurve;
  }, pid);
  ok('벨로시티 지우기: 효과와 속도 곡선이 사라진다', cleared);
}

// ==================== 10) 저장·불러오기(.hcut) 왕복 ====================
{
  await clean();
  const r = await S(async (ids) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    st.commit((p) => {
      for (const t of p.tracks) t.clips = [];
      p.loudTarget = -16;
    });
    const tr = h.useEditor.getState().project.tracks.find((t) => t.role === 'voice');
    const cid = h.useEditor.getState().placeMedia(ids, { trackId: tr.id, start: 0 });
    const f = h.audiofx.newFx('reverb', '홀');
    st.updateClip(cid, { afx: [f, h.audiofx.newFx('eq3', '라디오')] }, false);
    st.commit((p) => {
      p.tracks.find((t) => t.id === tr.id).volume = 0.7;
      p.tracks.find((t) => t.id === tr.id).solo = false;
    });
    const json = JSON.stringify(h.useEditor.getState().project);
    const back = JSON.parse(json);
    const c = back.tracks.flatMap((t) => t.clips)[0];
    return { n: c.afx.length, types: c.afx.map((x) => x.type), room: c.afx[0].p.room, vol: back.tracks.find((t) => t.id === tr.id).volume, lt: back.loudTarget };
  }, ids[noise]);
  ok('프로젝트 저장 JSON 에 효과 랙·트랙 음량·음량 기준이 들어가고 그대로 복원된다', r.n === 2 && r.types.join() === 'reverb,eq3' && r.room === 1 && r.vol === 0.7 && r.lt === -16);
}

ok('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
