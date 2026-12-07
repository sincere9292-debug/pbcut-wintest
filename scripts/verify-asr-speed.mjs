// 자동 자막 속도 검사(2026-12-07): 말소리만 받아쓰기(Silero VAD) + CPU 탐욕 디코딩이 예전과 같은 글·같은 단어 시각을 내는가.
// 같은 앱을 환경 변수만 바꿔 켜서 「예전(PBCUT_ASR_FAST=0)」과 「새것」을 나란히 돌린다.
//   cpu-* : PBCUT_ASR_CPU=1(-ng) — 그래픽카드 없는 윈도우 PC 흉내. 새것은 말소리만 + 탐욕 디코딩
//   gpu-* : 맥 기본(그래픽카드). 새것은 말소리만(빔 탐색 그대로)
// 재는 것: 걸린 시간, 말소리 비율, 글 유사도(예전 대비), 같은 단어의 시작 시각 차이(중앙값·90%), 긴 무음 안에 놓인 단어
//   node scripts/verify-asr-speed.mjs [영상 ...] [--modes cpu,gpu,gpu-greedy,model]
// model(2026-12-07, 자막 정확도): 같은 CPU 흉내(PBCUT_ASR_CPU=1)에서 「정확하게」(turbo) ↔ 「빠르게」(small) — 걸린 시간·글 유사도·
//   단어 시각 차이·다르게 적힌 단어 목록. PBCUT_CAPTION_MODEL=accurate|fast 로 설정 화면 없이 모델을 고른다
import { _electron as electron } from 'playwright';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const argv = process.argv.slice(2);
const mi = argv.indexOf('--modes');
const want = (mi >= 0 ? argv.splice(mi, 2)[1] : 'cpu,gpu').split(',');
const media = argv.length ? argv : ['KakaoTalk_Video_2026-12-04-15-43-07.mp4', 'KakaoTalk_Video_2026-12-04-15-42-53.mp4'].map((f) => join(homedir(), 'Downloads', f));
for (const m of media) if (!existsSync(m)) throw new Error('영상 없음: ' + m);
const MODES = {
  cpu: [
    { name: 'cpu-old', env: { PBCUT_ASR_CPU: '1', PBCUT_ASR_FAST: '0' } },
    { name: 'cpu-new', env: { PBCUT_ASR_CPU: '1' } },
  ],
  gpu: [
    { name: 'gpu-old', env: { PBCUT_ASR_FAST: '0' } },
    { name: 'gpu-new', env: {} },
  ],
  'gpu-greedy': [{ name: 'gpu-new-greedy', env: { PBCUT_ASR_GREEDY: '1' } }],
  model: [
    { name: 'cpu-accurate', env: { PBCUT_ASR_CPU: '1', PBCUT_CAPTION_MODEL: 'accurate' } },
    { name: 'cpu-fast', env: { PBCUT_ASR_CPU: '1', PBCUT_CAPTION_MODEL: 'fast' } },
  ],
};
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));

/** 한 설정으로 앱을 켜서 영상들을 차례로 받아쓴다 */
async function runMode(mode) {
  const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', ...mode.env } }));
  const infos = [];
  app.process().stdout.on('data', (b) => {
    for (const l of b.toString().split('\n')) if (l.startsWith('[asr] ')) infos.push(JSON.parse(l.slice(6)));
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.app');
  const out = {};
  for (const p of media) {
    const t0 = Date.now();
    const segs = await win.evaluate((p) => window.api.transcribe('asrspeed', p, { language: 'ko' }), p);
    const wall = (Date.now() - t0) / 1000;
    await new Promise((r) => setTimeout(r, 300));
    out[p] = { wall, segs, info: infos[infos.length - 1] };
    console.log(`  ${mode.name} ${basename(p)}: ${wall.toFixed(1)}초, 문장 ${segs.length}, 말소리 ${out[p].info?.frac ?? '?'}`);
  }
  await app.close();
  return out;
}

const norm = (s) => s.replace(/[\s.,!?。，…·~"'()\-]/g, '');
function lev(a, b) {
  let prev = new Uint32Array(b.length + 1).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Uint32Array(b.length + 1);
    cur[0] = i;
    for (let k = 1; k <= b.length; k++) cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const sim = (a, b) => 1 - lev(a, b) / Math.max(1, a.length, b.length);
/** 단어 글이 같은 것끼리 LCS 로 짝짓기 */
function matchWords(A, B) {
  const a = A.map((w) => norm(w.text)), b = B.map((w) => norm(w.text));
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) L[i][k] = a[i] && a[i] === b[k] ? L[i + 1][k + 1] + 1 : Math.max(L[i + 1][k], L[i][k + 1]);
  const pairs = [];
  for (let i = 0, k = 0; i < a.length && k < b.length; ) {
    if (a[i] && a[i] === b[k]) pairs.push([A[i++], B[k++]]);
    else if (L[i + 1][k] >= L[i][k + 1]) i++;
    else k++;
  }
  return pairs;
}
/** 다르게 적힌 단어(LCS 로 짝 못 지은 것)를 이어진 덩어리로: 「하고 있는지 → 하는지」 */
function wordDiff(A, B) {
  const a = A.map((w) => norm(w.text)), b = B.map((w) => norm(w.text));
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) L[i][k] = a[i] && a[i] === b[k] ? L[i + 1][k + 1] + 1 : Math.max(L[i + 1][k], L[i][k + 1]);
  const hunks = [];
  let cur = null;
  const flush = () => (cur && hunks.push(cur), (cur = null));
  let i = 0, k = 0;
  while (i < a.length || k < b.length) {
    if (i < a.length && k < b.length && a[i] && a[i] === b[k]) (flush(), i++, k++);
    else if (k >= b.length || (i < a.length && L[i + 1][k] >= L[i][k + 1])) ((cur ??= { at: A[i].t0, a: [], b: [] }).a.push(A[i].text), i++);
    else ((cur ??= { at: B[k].t0, a: [], b: [] }).b.push(B[k].text), k++);
  }
  flush();
  // 띄어쓰기만 다른 덩어리(「두가지와」↔「두 가지와」)는 따로 센다 — 글자는 같다
  return hunks.map((h) => ({ at: +h.at.toFixed(2), from: h.a.join(' '), to: h.b.join(' '), n: Math.max(h.a.length, h.b.length), spaceOnly: norm(h.a.join('')) === norm(h.b.join('')) }));
}
const q = (xs, p) => (xs.length ? [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
/** 독립 기준: ffmpeg silencedetect 로 잰 2초 넘는 무음 */
function longSilences(p) {
  const r = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', p, '-af', 'silencedetect=noise=-35dB:d=2', '-f', 'null', '-'], { encoding: 'utf8' });
  const out = [];
  let cur = null;
  for (const l of r.stderr.split(/\r?\n/)) {
    const s = l.match(/silence_start: ([\d.]+)/), e = l.match(/silence_end: ([\d.]+)/);
    if (s) cur = +s[1];
    if (e && cur !== null) (out.push([cur, +e[1]]), (cur = null));
  }
  return out;
}

const res = {};
for (const k of want) for (const mode of MODES[k] ?? []) {
  console.log(`\n== ${mode.name} ${JSON.stringify(mode.env)}`);
  res[mode.name] = await runMode(mode);
}

const report = [];
const pairs = [['cpu-old', 'cpu-new'], ['gpu-old', 'gpu-new'], ['gpu-old', 'gpu-new-greedy'], ['gpu-old', 'cpu-new'], ['cpu-accurate', 'cpu-fast']].filter(([o, n]) => res[o] && res[n]);
for (const p of media) {
  const sil = longSilences(p);
  for (const [o, n] of pairs) {
    const O = res[o][p], N = res[n][p];
    const ow = O.segs.flatMap((s) => s.words), nw = N.segs.flatMap((s) => s.words);
    const textSim = sim(norm(O.segs.map((s) => s.text).join('')), norm(N.segs.map((s) => s.text).join('')));
    const m = matchWords(ow, nw);
    const d = m.map(([a, b]) => Math.abs(b.t0 - a.t0));
    const regions = N.info?.regions ?? null;
    // 잘라 낸 곳(구간 밖) 중 2초 넘는 무음: 새 단어가 그 안에 놓이면 시각 되돌리기가 틀린 것.
    // 앞뒤 1초는 봐준다 — alignSegments 가 단어 시작을 음량으로 잰 말 시작까지 최대 0.9초 당기기 때문(예전 결과도 같은 자리)
    const cut = [];
    if (regions) {
      let t = 0;
      for (const [a, b] of regions) (a - t >= 2 && cut.push([t, a]), (t = b));
      if (N.info.full - t >= 2) cut.push([t, N.info.full]);
    }
    const inside = (w, gs, e = 0.3) => gs.some(([a, b]) => w.t0 > a + e && w.t0 < b - e);
    const inCut = nw.filter((w) => inside(w, cut, 1));
    // 문장 안에서 단어 사이가 3초 넘게 벌어진 곳(이어 붙인 wav 에서 whisper 가 떨어진 말을 한 문장으로 묶은 흔적)
    const wideGaps = (segs) => segs.reduce((n, s) => n + s.words.filter((w, i) => i && w.t0 - s.words[i - 1].t1 > 3).length, 0);
    const silNew = nw.filter((w) => inside(w, sil, 1)).length, silOld = ow.filter((w) => inside(w, sil, 1)).length;
    // 예전 결과의 단어 중 새 구간 밖에 있던 것(말소리 찾기가 놓쳤을 수 있는 말)
    const lost = regions ? ow.filter((w) => !regions.some(([a, b]) => w.t0 >= a - 0.05 && w.t0 <= b + 0.05)) : [];
    const r = {
      file: basename(p), old: o, new: n, oldSec: +O.wall.toFixed(1), newSec: +N.wall.toFixed(1), speedup: +(O.wall / N.wall).toFixed(2),
      speechFrac: N.info?.frac, vad: N.info?.vad, words: [ow.length, nw.length], matched: m.length, textSim: +textSim.toFixed(3),
      medianMs: Math.round(q(d, 0.5) * 1000), p90Ms: Math.round(q(d, 0.9) * 1000), wordsInCutSilence: inCut.length, wideGapsInSentence: [wideGaps(O.segs), wideGaps(N.segs)], sentences: [O.segs.length, N.segs.length], wordsInLongSilence: [silOld, silNew], oldWordsOutsideRegions: lost.map((w) => `${w.text}@${w.t0.toFixed(2)}`),
    };
    report.push(r);
    console.log(`\n${r.file} ${o} → ${n}: ${r.oldSec}s → ${r.newSec}s (×${r.speedup}), 말소리 ${r.speechFrac} (${r.vad}), 단어 ${r.words.join('→')} 짝 ${r.matched}, 글 유사도 ${r.textSim}, 시작 차이 중앙 ${r.medianMs}ms / 90% ${r.p90Ms}ms, 문장 ${r.sentences.join('→')}(문장 안 3초+ 틈 ${r.wideGapsInSentence.join('→')}), 잘라 낸 무음 안 단어 ${r.wordsInCutSilence}, 긴 무음(-35dB) 안 단어 예전 ${silOld} / 새 ${silNew}, 예전 단어 중 구간 밖 ${lost.length}${lost.length ? ': ' + r.oldWordsOutsideRegions.join(' ') : ''}`);
    if (inCut.length) console.log('   잘라 낸 무음 안:', inCut.map((w) => `${w.text}@${w.t0.toFixed(2)}`).join(' '));
    if (n === 'cpu-fast') {
      // 빠르게(small) ↔ 정확하게(turbo): 같은 말소리 구간·같은 시간 되돌리기, 모델만 다르다
      const diff = wordDiff(ow, nw);
      r.model = [O.info?.model, N.info?.model];
      r.asrSec = [O.info?.sec, N.info?.sec];
      const real = diff.filter((h) => !h.spaceOnly);
      r.diffWords = real.reduce((t, h) => t + h.n, 0);
      r.spaceOnly = diff.length - real.length;
      r.diff = diff;
      console.log(`   모델 ${r.model.join('→')}, whisper 만 ${r.asrSec.join('s → ')}s, 다르게 적힌 단어 ${r.diffWords}개(덩어리 ${real.length}) + 띄어쓰기만 다른 곳 ${r.spaceOnly}`);
      for (const h of diff) console.log(`     @${h.at}s 「${h.from || '∅'}」 → 「${h.to || '∅'}」${h.spaceOnly ? ' (띄어쓰기만)' : ''}`);
      ok(O.info?.model === 'accurate' && N.info?.model === 'fast', `${r.file} 모델이 설정대로(${r.model.join('→')})`);
      ok(N.wall < O.wall * 0.6, `${r.file} 빠르게가 확실히 빠름(${r.oldSec}s → ${r.newSec}s, ×${r.speedup})`);
      // 같은 모델끼리의 속도 개선(위 -new 검사, 0.85)과 달리 서로 다른 모델 비교 — 작은 모델은 오타가 늘어나는 게 정상이라 0.8(띄어쓰기 무시)
      ok(r.textSim >= 0.8, `${r.file} 글 유사도 ${r.textSim} ≥ 0.8`);
      ok(r.medianMs < 60 && r.p90Ms < 200, `${r.file} 같은 단어 시작 차이 중앙 ${r.medianMs}ms < 60, 90% ${r.p90Ms}ms < 200`);
      ok(r.wordsInCutSilence === 0, `${r.file} 잘라 낸 긴 무음 안에 단어 없음(${r.wordsInCutSilence})`);
      ok(silNew <= silOld + 1, `${r.file} 긴 무음(-35dB) 안 단어가 늘지 않음(${silOld}→${silNew})`);
    }
    if (n.endsWith('-new') && o.slice(0, 3) === n.slice(0, 3)) {
      ok(N.info?.frac < 0.85 ? N.wall < O.wall : true, `${r.file} ${n} 더 빠름(×${r.speedup})`);
      ok(r.medianMs < 60 && r.p90Ms < 150, `${r.file} ${n} 단어 시작 차이 중앙 ${r.medianMs}ms < 60, 90% ${r.p90Ms}ms < 150`);
      ok(r.wordsInCutSilence === 0, `${r.file} ${n} 잘라 낸 긴 무음 안에 단어 없음(${r.wordsInCutSilence})`);
      ok(silNew <= silOld, `${r.file} ${n} 긴 무음(-35dB) 안 단어가 늘지 않음(${silOld}→${silNew})`);
      ok(r.wideGapsInSentence[1] <= r.wideGapsInSentence[0] + 1, `${r.file} ${n} 떨어진 말을 한 문장으로 묶지 않음(문장 안 3초+ 틈 ${r.wideGapsInSentence.join('→')})`);
      // 글 기준: 맥 그래픽카드 예전 결과(gpu-old)가 있으면 그것. CPU 빔 탐색(cpu-old)은 말 없는 시연 구간에서 같은 문장을 되풀이하는
      // 환각이 심해(실측 15-42-53: 단어 221개 중 ~100개가 「손잡이 너비 그리고 팔꿈치…」 반복) 기준으로 삼기 어렵다
      const ref = res['gpu-old']?.[p] ?? O;
      const refSim = sim(norm(ref.segs.map((s) => s.text).join('')), norm(N.segs.map((s) => s.text).join('')));
      ok(refSim >= 0.85, `${r.file} ${n} 글 유사도(기준 ${ref === O ? o : 'gpu-old'}) ${refSim.toFixed(3)} ≥ 0.85`);
    }
  }
}
mkdirSync(join(root, 'test-media', 'out'), { recursive: true });
writeFileSync(join(root, 'test-media', 'out', `asr-speed-${process.platform}.json`), JSON.stringify({ report, raw: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([p, x]) => [basename(p), { wall: x.wall, info: x.info, segs: x.segs }]))])) }, null, 1));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
