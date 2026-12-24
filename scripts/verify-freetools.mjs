// 무료 도구 검증(2026-12): 효과음 만들기(earshot) · 영상 맞춤 효과음 · 자막 오타 검수 · 내 목소리(CosyVoice) — 빌드한 실제 앱을 띄워서 잰다.
//  - earshot: 빈 임시 폴더(PBCUT_EARSHOT_ROOT)에 엔진을 처음부터 설치 → 화면에서 「3가지 만들기」 → 3개가 생기고 넣기 누르면 타임라인·내 자료에 들어감.
//    소리는 직접 잰다: 길이(요청 1초 ±10ms) · 무음 아님(평균 -50dB 이상) · 클리핑 없음(최대 -0.1dB 이하) · 세 개가 서로 다름
//  - 영상 맞춤: 메인 트랙 컷 2곳(하나는 전환 0.6초)에 넣은 휙 소리의 가장 큰 순간(10ms 창 에너지 최대)이 컷 시각 ±30ms
//  - 오타 검수: 심어 둔 오타(광배끈·승모끈이·대드리프트는)가 고쳐지고 나머지 단어·단어 수·시간은 그대로, 실행 취소 한 번에 원래대로.
//    용어집만(언어 AI 끔) + 언어 AI(받아 둔 경우) 둘 다. 화면의 검수 창으로도 한 번
//  - 내 목소리: test-media/speech.wav(10초 한국어)로 목소리를 만들고(본인 확인 없으면 거절) 한국어 문장을 읽힘 →
//    whisper 로 다시 받아써 글자 오류율(CER) < 15% · 목소리 높이(기본 주파수 중앙값)가 원래 목소리의 ±25% 안 · 실시간 배율(RTF) 보고
//    모델은 PBCUT_COSY_MODEL_SRC(이미 받은 폴더)가 있으면 크기·SHA-256 확인 후 가져다 쓴다(없으면 Hugging Face 에서 받는다 — 약 4.4GB)
// 실행: npm run build && node scripts/verify-freetools.mjs   (ONLY=earshot|fit|proof|voice 로 일부만)
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { root, launchOpts, vbin, whisperModel } from './lib/env.mjs';

const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const want = (k) => !only || only.test(k);
const t0 = Date.now();
const lap = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

// ---------------- 소리 재기 ----------------
const ff = (args) => spawnSync(vbin('ffmpeg'), ['-hide_banner', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
const probeDur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();
function volume(f) {
  const s = ff(['-i', f, '-af', 'volumedetect', '-f', 'null', '-']).stderr;
  return { mean: +(s.match(/mean_volume: (-?[\d.]+)/)?.[1] ?? -99), max: +(s.match(/max_volume: (-?[\d.]+)/)?.[1] ?? -99) };
}
/** 모노 float32 샘플 */
function samples(f, sr = 16000) {
  const r = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', f, '-f', 'f32le', '-ac', '1', '-ar', String(sr), '-'], { maxBuffer: 256 << 20 });
  const b = r.stdout;
  return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4));
}
/** 가장 큰 순간(10ms 창 에너지 최대)의 시각 */
function peakTime(f) {
  const sr = 16000;
  const x = samples(f, sr);
  const w = sr / 100;
  let best = 0;
  let at = 0;
  for (let i = 0; i + w <= x.length; i += w / 2) {
    let e = 0;
    for (let k = 0; k < w; k++) e += x[i + k] * x[i + k];
    if (e > best) (best = e), (at = (i + w / 2) / sr);
  }
  return at;
}
/** 목소리 높이: 40ms 창 자기상관으로 70~400Hz 기본 주파수, 유성 구간만의 중앙값 */
function pitchMedian(f) {
  const sr = 16000;
  const x = samples(f, sr);
  const W = 640;
  const f0s = [];
  let rmsAll = 0;
  for (let i = 0; i < x.length; i++) rmsAll += x[i] * x[i];
  rmsAll = Math.sqrt(rmsAll / Math.max(1, x.length));
  for (let i = 0; i + W <= x.length; i += 320) {
    let e = 0;
    for (let k = 0; k < W; k++) e += x[i + k] * x[i + k];
    if (Math.sqrt(e / W) < rmsAll * 0.6) continue;
    let bestR = 0;
    let bestL = 0;
    for (let L = Math.floor(sr / 400); L <= Math.floor(sr / 70); L++) {
      let r = 0, a = 0, b = 0;
      for (let k = 0; k + L < W; k++) (r += x[i + k] * x[i + k + L]), (a += x[i + k] ** 2), (b += x[i + k + L] ** 2);
      const n = r / Math.sqrt(a * b + 1e-12);
      if (n > bestR) (bestR = n), (bestL = L);
    }
    if (bestR > 0.6 && bestL) f0s.push(sr / bestL);
  }
  f0s.sort((a, b) => a - b);
  return { median: f0s.length ? f0s[Math.floor(f0s.length / 2)] : 0, voiced: f0s.length };
}
const md5 = (f) => createHash('md5').update(readFileSync(f)).digest('hex');
function cer(ref, hyp) {
  const norm = (s) => s.replace(/[^\p{L}\p{N}]/gu, '');
  const a = [...norm(ref)], b = [...norm(hyp)];
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length] / Math.max(1, a.length);
}

// ---------------- 앱 ----------------
const earRoot = mkdtempSync(join(tmpdir(), 'pbcut-earshot-'));
const COSY_SRC = process.env.PBCUT_COSY_MODEL_SRC || join(homedir(), 'workspace/pbcut-vendor/cosyvoice/CosyVoice/pretrained_models/Fun-CosyVoice3-0.5B');
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', PBCUT_EARSHOT_ROOT: earRoot, PBCUT_COSY_MODEL_SRC: COSY_SRC } }));
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/ERR_FILE_NOT_FOUND|favicon|odml\.pa\.googleapis|net::/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const S = (fn, arg) => win.evaluate(fn, arg);
const tab = (name) => win.locator(`.tabs .tab[title="${name}"]`).click();

const fresh = () =>
  S(() => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const p = st.project;
    st.load({ ...structuredClone(p), media: {}, aiVoice: undefined, tracks: p.tracks.map((t) => ({ ...t, clips: [] })) });
    st.setAspect('9:16');
  });

// ======================================================================
// 1) 효과음 만들기: 빈 폴더에 엔진 설치 → 화면에서 3가지 만들기 → 넣기
// ======================================================================
if (want('earshot')) {
  await fresh();
  const st0 = await S(() => window.api.sfxStatus());
  ok('earshot: starts not installed in an empty engine folder', st0.installed === false, earRoot);
  await tab('효과음');
  const input = win.locator('[data-testid=sfx-maker] input[aria-label="만들 효과음"]');
  await input.fill('묵직한 휙');
  await win.locator('[data-testid=sfx-maker] select[aria-label="효과음 길이"]').selectOption('1');
  const tInst = Date.now();
  await win.locator('[data-testid=sfx-maker] button', { hasText: '3가지 만들기' }).click();
  await win.waitForSelector('[data-testid=sfx-takes] li', { timeout: 15 * 60_000 });
  const installSec = (Date.now() - tInst) / 1000;
  const n = await win.locator('[data-testid=sfx-takes] li').count();
  ok('earshot: first use installs the engine (bundled uv, no git) and shows 3 takes', n === 3, `${n} takes · install+make ${installSec.toFixed(0)}s · ${lap()}`);
  const st1 = await S(() => window.api.sfxStatus());
  ok('earshot: engine marked installed after first use', st1.installed === true);
  const pyFreeze = spawnSync(join(earRoot, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'), ['-c', 'import earshot,numpy,scipy;print(earshot.__file__, numpy.__version__, scipy.__version__)'], { encoding: 'utf8' });
  ok('earshot: installed versions are the pinned ones (numpy 2.2.6 · scipy 1.15.3)', /2\.2\.6 1\.15\.3/.test(pyFreeze.stdout), pyFreeze.stdout.trim());
  ok('earshot: install cache removed after success', !existsSync(join(earRoot, 'uv-cache')));

  // 넣기: 재생 헤드(2초)에 들어가고 내 자료에 저장
  await S(() => window.__hanra.useEditor.getState().setTime(2));
  const mineBefore = (await S(() => window.api.sfxMine())).length;
  await win.locator('[data-testid=sfx-takes] button[aria-label="1번 넣기"]').click();
  await win.waitForFunction(() => window.__hanra.useEditor.getState().project.tracks.some((t) => t.role === 'sfx' && t.clips.length > 0), null, { timeout: 60_000 });
  const placed = await S(() => {
    const p = window.__hanra.useEditor.getState().project;
    const tr = p.tracks.find((t) => t.role === 'sfx');
    const c = tr.clips[0];
    return { start: c.start, dur: c.duration, name: c.name, media: p.media[c.mediaId]?.path };
  });
  const mineAfter = await S(() => window.api.sfxMine());
  ok('earshot: 「넣기」 puts the sound on the sfx track at the playhead', Math.abs(placed.start - 2) < 0.01 && Math.abs(placed.dur - 1) < 0.02, JSON.stringify(placed));
  ok('earshot: 「넣기」 also saves it to 내 자료 (my-library/sounds)', mineAfter.length === mineBefore + 1 && /my-library[\\/]sounds/.test(mineAfter[mineAfter.length - 1].path), mineAfter.map((m) => m.name).join(', '));
  await S((f) => window.api.sfxRemoveMine(f), mineAfter[mineAfter.length - 1].file); // 검사용 소리는 지운다

  // 소리 재기(같은 요청을 API 로 한 번 더 — 두 번째부터는 빠르다)
  const tm = Date.now();
  const takes = await S(() => window.api.sfxMake('t-measure', '묵직한 휙', { n: 3, dur: 1 }));
  const makeSec = (Date.now() - tm) / 1000;
  const m = takes.map((t) => ({ dur: probeDur(t.path), ...volume(t.path), md5: md5(t.path) }));
  ok('earshot: second make is fast (engine warm)', makeSec < 20, `${makeSec.toFixed(1)}s`);
  ok('earshot: 3 sounds, each exactly the requested 1.0s (±10ms)', m.length === 3 && m.every((x) => Math.abs(x.dur - 1) <= 0.01), m.map((x) => x.dur.toFixed(3)).join(' / '));
  ok('earshot: not silent (mean volume > -50 dB)', m.every((x) => x.mean > -50), m.map((x) => x.mean).join(' / '));
  ok('earshot: no clipping (max volume ≤ -0.1 dB)', m.every((x) => x.max <= -0.1), m.map((x) => x.max).join(' / '));
  ok('earshot: the three takes are different sounds', new Set(m.map((x) => x.md5)).size === 3);
  ok('earshot: Korean request translated for the engine (묵직한 휙 → heavy whoosh)', /whoosh/.test(takes[0].en) && /heavy/.test(takes[0].en), takes[0].en);
  const tr = await S(() => Promise.all(['뿅', '박수 소리', '덤벨 내려놓는 소리', 'a soft click'].map((x) => window.api.sfxTranslate(x))));
  ok('earshot: built-in dictionary covers common words (뿅→pop, 박수→applauding, 덤벨 내려놓는→dumbbell put down; English passes through)', /pop/.test(tr[0].en) && /applaud/.test(tr[1].en) && /dumbbell put down/.test(tr[2].en) && tr[3].en === 'a soft click' && tr.every((x) => !x.rest), JSON.stringify(tr));
  const other = await S(() => window.api.sfxMake('t-measure2', '뿅', { n: 3 }));
  const ov = other.map((t) => ({ dur: probeDur(t.path), ...volume(t.path) }));
  ok('earshot: auto length works too (뿅 — short, non-silent, unclipped)', ov.length === 3 && ov.every((x) => x.dur > 0.05 && x.dur < 3 && x.mean > -55 && x.max <= -0.1), JSON.stringify(ov));
  // 다시 시작해도 설치가 유지됨(다시 받지 않음)
  const again = await S(() => window.api.sfxStatus());
  ok('earshot: stays installed (no re-download on next use)', again.installed);
}

// ======================================================================
// 2) 영상 맞춤 효과음: 컷 2곳(하나는 전환) — 가장 큰 순간 = 컷
// ======================================================================
if (want('fit')) {
  await fresh();
  await S((v) => (window.__testVideo = v), join(root, 'test-media', 'talk_landscape.mp4'));
  const cuts = await S(async () => {
    const h = window.__hanra;
    const [id] = await h.importPaths([window.__testVideo]);
    const st = h.useEditor.getState();
    const main = st.project.tracks.find((t) => t.role === 'main').id;
    const d = st.project.media[id].duration;
    for (let k = 0; k < 3; k++) h.useEditor.getState().placeMedia(id, { trackId: main, start: k * d });
    h.useEditor.getState().commit((p) => {
      const c = p.tracks.find((t) => t.role === 'main').clips.sort((a, b) => a.start - b.start)[2];
      c.transition = { type: 'fade', duration: 0.6 };
    });
    h.useEditor.getState().select([]);
    return h.freeTools.fitPoints().map((x) => x.t);
  });
  ok('fit: finds the 2 cuts on the main track', cuts.length === 2, cuts.join(', '));
  const before = await S(() => window.__hanra.useEditor.getState().past.length);
  const out = await S((sound) => window.__hanra.freeTools.fitWhooshes(sound), 'whoosh_fast/crisp');
  const placed = await S(() => {
    const p = window.__hanra.useEditor.getState().project;
    return p.tracks.filter((t) => t.role === 'sfx').flatMap((t) => t.clips).filter((c) => c.name === '맞춤 효과음').map((c) => ({ start: c.start, dur: c.duration, path: p.media[c.mediaId].path })).sort((a, b) => a.start - b.start);
  });
  const errs = placed.map((c, i) => (c.start + peakTime(c.path) - cuts[i]) * 1000);
  ok('fit: one whoosh per cut on the sfx track', placed.length === 2 && out?.length === 2, JSON.stringify(placed.map((p) => [p.start.toFixed(3), p.dur.toFixed(2)])));
  ok('fit: loudest moment lands on the cut (±30ms, measured from the placed file)', errs.length === 2 && errs.every((e) => Math.abs(e) <= 30), errs.map((e) => e.toFixed(1) + 'ms').join(' / '));
  ok('fit: whoosh at the 0.6s transition is longer than at the plain cut', placed[1]?.dur > placed[0]?.dur, placed.map((p) => p.dur).join(' vs '));
  const fv = placed.map((c) => volume(c.path));
  ok('fit: whooshes are non-silent and unclipped', fv.every((x) => x.mean > -50 && x.max <= -0.1), JSON.stringify(fv));
  await S(() => window.__hanra.useEditor.getState().undo());
  const left = await S(() => window.__hanra.useEditor.getState().project.tracks.flatMap((t) => t.clips).filter((c) => c.name === '맞춤 효과음').length);
  ok('fit: one undo removes all placed whooshes', left === 0, `left ${left} · history ${before}`);
}

// ======================================================================
// 3) 자막 오타 검수
// ======================================================================
const LINES = [
  '오늘은 광배끈 운동을 해 볼게요',
  '승모끈이 뭉치면 어깨가 아파요',
  '대드리프트는 허리를 곧게 펴고 하세요',
  '스쿼트할 때 무릎과 발끝 방향을 맞춰 주세요',
  '벤치프레스는 견갑골을 모으고 내립니다',
  '오늘도 끝까지 함께해 주셔서 감사합니다',
];
const PLANTED = { 광배끈: '광배근', 승모끈이: '승모근이', 대드리프트는: '데드리프트는' };
async function setupCaptions() {
  await fresh();
  await S((lines) => {
    const h = window.__hanra;
    const st = h.useEditor.getState();
    const cap = st.project.tracks.find((t) => t.role === 'caption')?.id;
    lines.forEach((l, i) => {
      const id = h.useEditor.getState().addText(l, 'basic', { start: i * 3, duration: 2.8, trackId: cap });
      const ws = l.split(' ').map((w, k, a) => ({ t0: (k * 2.8) / a.length, t1: ((k + 1) * 2.8) / a.length, text: w }));
      h.useEditor.getState().updateClip(id, { caption: true, words: ws }, true);
    });
  }, LINES);
}
const snapshotCaps = () => S(() => window.__hanra.proofread.captionClips(window.__hanra.useEditor.getState().project.tracks).map((c) => ({ text: c.text, words: c.words.map((w) => [w.text, w.t0, w.t1]), start: c.start, dur: c.duration })));
function checkFixed(label, before, after) {
  let plantedOk = 0;
  let untouched = 0;
  let changedWrong = [];
  for (let i = 0; i < before.length; i++) {
    const b = before[i], a = after[i];
    b.words.forEach(([w, t0, t1], k) => {
      const [aw, a0, a1] = a.words[k] ?? [];
      if (a0 !== t0 || a1 !== t1) changedWrong.push(`time ${w}`);
      if (PLANTED[w]) aw === PLANTED[w] ? plantedOk++ : changedWrong.push(`${w}→${aw}(want ${PLANTED[w]})`);
      else if (aw === w) untouched++;
      else changedWrong.push(`${w}→${aw}`);
    });
    if (a.words.length !== b.words.length || a.start !== b.start || a.dur !== b.dur) changedWrong.push(`count/time line ${i}`);
    if (a.text !== a.words.map((w) => w[0]).join(' ')) changedWrong.push(`text≠words line ${i}`);
  }
  const total = before.reduce((s, b) => s + b.words.length, 0);
  ok(`${label}: planted typos fixed (광배끈→광배근 · 승모끈이→승모근이 · 대드리프트는→데드리프트는)`, plantedOk === 3, `${plantedOk}/3`);
  ok(`${label}: every correct word untouched, word count & timing identical`, untouched === total - 3 && !changedWrong.length, changedWrong.join(', ') || `${untouched} words`);
}
if (want('proof')) {
  // 순수 함수(화면 없이): 용어집 규칙
  const pure = await S(() => {
    const p = window.__hanra.proofread;
    return {
      n: p.GLOSSARY.length,
      a: p.glossaryFix('광배끈'), b: p.glossaryFix('승모끈이'), c: p.glossaryFix('대드리프트는'), d: p.glossaryFix('스코트를'), e: p.glossaryFix('데드리프트를'),
      f: p.glossaryFix('스쿠터를'), g: p.glossaryFix('바배로'), h: p.glossaryFix('"광배끈,"'),
      acc: [p.acceptAiFix('됬다', '됐다'), p.acceptAiFix('무릎', '어깨'), p.acceptAiFix('열', '10'), p.acceptAiFix('광배근', '광배끈'), p.acceptAiFix('해볼게요', '해 볼게요')],
    };
  });
  ok('proof: glossary has ~80 fitness/anatomy terms (resources/glossary_ko.txt)', pure.n >= 75, `${pure.n} terms`);
  ok('proof: glossary fixes typos and keeps particles/punctuation', pure.a === '광배근' && pure.b === '승모근이' && pure.c === '데드리프트는' && pure.d === '스쿼트를' && pure.g === '바벨로' && pure.h === '"광배근,"', JSON.stringify(pure));
  ok('proof: glossary leaves correct terms and unrelated words alone (데드리프트를 · 스쿠터를)', pure.e === null && pure.f === null);
  ok('proof: AI-edit guard — accepts sound-alike typo, rejects meaning change / number change / un-fixing a glossary term / splitting words', JSON.stringify(pure.acc) === '[true,false,false,false,false]', JSON.stringify(pure.acc));

  // 용어집만(언어 AI 없이 — 모델이 없는 PC 와 같은 경로)
  await setupCaptions();
  const before = await snapshotCaps();
  const g = await S(async () => {
    const r = await window.__hanra.freeTools.proofreadScan({ ai: false }, () => {});
    const hist = window.__hanra.useEditor.getState().past.length;
    const n = window.__hanra.freeTools.applyProofread(r.fixes);
    return { fixes: r.fixes.map((f) => `${f.from}→${f.to}`), aiUsed: r.aiUsed, n, hist, hist2: window.__hanra.useEditor.getState().past.length };
  });
  ok('proof(glossary-only): no AI used, works offline', g.aiUsed === false, g.fixes.join(', '));
  checkFixed('proof(glossary-only)', before, await snapshotCaps());
  ok('proof(glossary-only): applying is exactly one history step', g.hist2 === g.hist + 1, `${g.hist}→${g.hist2}`);
  await S(() => window.__hanra.useEditor.getState().undo());
  const undone = await snapshotCaps();
  ok('proof(glossary-only): one undo restores the original captions', JSON.stringify(undone) === JSON.stringify(before));

  // 언어 AI(받아 둔 경우) + 화면 검수 창
  const llm = await S(() => window.api.longformLlmReady());
  if (!llm) ok('proof(AI): local LLM model present for the AI pass', false, 'Qwen 모델이 없어 AI 경로를 건너뜀(용어집 경로만 검증)');
  else {
    await setupCaptions();
    const b2 = await snapshotCaps();
    await tab('자막');
    const tAi = Date.now();
    await win.locator('[data-testid=proofread-open]').click();
    await win.waitForSelector('[data-testid=proofread-apply]:not([disabled])', { timeout: 10 * 60_000 });
    const items = await win.locator('[data-testid=proofread-list] li').allInnerTexts();
    ok('proof(AI): review dialog lists before→after with checkboxes (all checked)', items.length >= 3 && (await win.locator('[data-testid=proofread-list] input:checked').count()) === items.length, items.map((x) => x.split('\n')[0]).join(' | '));
    ok('proof(AI): dialog says the local AI was used', await win.locator('[data-testid=proofread-dialog]').getByText('내 컴퓨터 AI').count() > 0, `${((Date.now() - tAi) / 1000).toFixed(0)}s`);
    await win.locator('[data-testid=proofread-apply]').click();
    checkFixed('proof(AI)', b2, await snapshotCaps());
    await S(() => window.__hanra.useEditor.getState().undo());
    ok('proof(AI): one undo restores everything', JSON.stringify(await snapshotCaps()) === JSON.stringify(b2));
  }
}

// ======================================================================
// 4) 내 목소리(CosyVoice)
// ======================================================================
if (want('voice')) {
  const vs = await S(() => window.api.voiceStatus());
  ok('voice: supported on this Mac (hidden on Windows)', vs.supported === (process.platform !== 'win32'), JSON.stringify(vs));
  if (vs.supported) {
    const prompt = join(root, 'test-media', 'speech.wav');
    const refused = await S((p) => window.api.voiceCreate('vc0', { path: p, name: '거절', consent: false }).then(() => 'made', (e) => e.message), prompt);
    ok('voice: refuses to make a voice without the owner/permission confirmation', /허락/.test(refused), refused);
    const short = await S((p) => window.api.voiceCreate('vc1', { path: p, start: 0, dur: 3, name: '짧음', consent: true }).then(() => 'made', (e) => e.message), prompt);
    ok('voice: refuses clips shorter than 5s', /5~15초/.test(short), short);
    const tIn = Date.now();
    await S(() => window.__hanra.useEditor.getState().setJob('vi', { label: 'v', msg: '', ratio: 0 }));
    const inst = await S(() => window.api.voiceInstall('vi').then(() => 'ok', (e) => e.message));
    const instSec = (Date.now() - tIn) / 1000;
    ok('voice: engine + model install (uv python 3.10 env, model sha-checked)', inst === 'ok', `${inst} · ${instSec.toFixed(0)}s`);
    if (inst === 'ok') {
      const v = await S((p) => window.api.voiceCreate('vc2', { path: p, name: '테스트 목소리', consent: true }), prompt);
      ok('voice: prompt text auto-transcribed with whisper', /스쿼트/.test(v.text) && v.seconds > 9, `${v.seconds}s · ${v.text}`);
      const list = await S(() => window.api.aiVoices());
      ok('voice: shows up in every AI voice picker as 「내 목소리 · 이름」', list.some((x) => x.id === `my:${v.id}` && x.name === '내 목소리 · 테스트 목소리'), list.map((x) => x.name).slice(-3).join(', '));
      const SENT = '오늘은 데드리프트를 할 때 허리를 곧게 펴는 방법을 알려 드릴게요.';
      const tS = Date.now();
      const wav = await S(([t, id]) => window.api.aiTts('vt', t, { lang: 'ko', voice: `my:${id}`, speed: 1 }), [SENT, v.id]);
      const synthSec = (Date.now() - tS) / 1000;
      const stats = await S(() => window.api.voiceStats());
      const dur = probeDur(wav);
      const vol = volume(wav);
      ok('voice: synthesized Korean sentence (non-silent, plausible length, unclipped)', dur > 3 && dur < 20 && vol.mean > -40 && vol.max <= 0, `${dur.toFixed(2)}s · mean ${vol.mean} · max ${vol.max}`);
      const wm = whisperModel();
      if (wm) {
        const w16 = join(tmpdir(), `pbcut-cosy-${Date.now()}.wav`);
        ff(['-y', '-i', wav, '-ar', '16000', '-ac', '1', w16]);
        const hyp = spawnSync(vbin('whisper-cli'), ['-m', wm, '-l', 'ko', '-nt', '-f', w16], { encoding: 'utf8' }).stdout.trim();
        rmSync(w16, { force: true });
        const c = cer(SENT, hyp);
        ok('voice: whisper reads it back — CER < 15%', c < 0.15, `CER ${(c * 100).toFixed(1)}% · 「${hyp}」`);
      } else ok('voice: whisper model present for read-back', false, 'whisper 모델 없음');
      const pp = pitchMedian(prompt);
      const po = pitchMedian(wav);
      const ratio = po.median / pp.median;
      ok('voice: speaker sanity — pitch median within ±25% of the prompt voice', ratio > 0.75 && ratio < 1.25, `prompt ${pp.median.toFixed(0)}Hz → clone ${po.median.toFixed(0)}Hz (${ratio.toFixed(2)}x, ${po.voiced} voiced frames)`);
      // 대조: Supertonic 남성 목소리는 높이가 다르게 나와야(재는 방법이 목소리를 구별한다는 확인)
      const male = await S((t) => window.api.aiTts('vm', t, { lang: 'ko', voice: 'M2', speed: 1 }), SENT);
      const pm = pitchMedian(male);
      ok('voice: (control) the pitch measure separates a different voice (Supertonic M2 outside ±25%)', Math.abs(pm.median / pp.median - 1) > 0.25, `M2 ${pm.median.toFixed(0)}Hz`);
      console.log(`INFO voice RTF: device ${stats?.device} · model load ${stats?.loadSec}s · synth ${stats?.sec}s for ${stats?.audioSec}s audio → RTF ${stats?.rtf?.toFixed(2)} · wall ${synthSec.toFixed(1)}s`);
      // 두 번째(엔진이 떠 있음): 짧은 문장 RTF
      const tW = Date.now();
      await S(([t, id]) => window.api.aiTts('vt2', t, { lang: 'ko', voice: `my:${id}`, speed: 1.1 }), ['스쿼트는 엉덩이를 뒤로 빼면서 앉으세요.', v.id]);
      const st2 = await S(() => window.api.voiceStats());
      console.log(`INFO voice RTF (warm): synth ${st2?.sec}s for ${st2?.audioSec}s → RTF ${st2?.rtf?.toFixed(2)} · wall ${((Date.now() - tW) / 1000).toFixed(1)}s`);
      ok('voice: resident engine — second request skips model load', (Date.now() - tW) / 1000 < synthSec + 5, `${((Date.now() - tW) / 1000).toFixed(1)}s`);
      // 화면: 내레이션으로 넣으면 AI 표시 + 내보내기 창에 복제 목소리 안내
      await fresh();
      // 위에서 만든 문장·속도와 같게 → 캐시를 써서 다시 합성하지 않는다
      await S(([t, id]) => window.__hanra.actions.addTTS(t, `my:${id}`, 1.1, { engine: 'ai', lang: 'ko' }), ['스쿼트는 엉덩이를 뒤로 빼면서 앉으세요.', v.id]);
      const aiFlag = await S(() => window.__hanra.useEditor.getState().project.aiVoice);
      ok('voice: narration with my voice sets the project AI-voice flag', aiFlag === true);
      await S(() => window.dispatchEvent(new Event('pbcut:open-export')));
      const note = await win.waitForSelector('[data-testid=clone-voice-note]', { timeout: 10_000 }).then(() => true, () => false);
      ok('voice: export dialog shows the cloned-voice disclosure', note);
      await win.keyboard.press('Escape');
      await S((id) => window.api.voiceRemove(id), v.id);
    }
  }
}

ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
rmSync(earRoot, { recursive: true, force: true });
const pass = results.filter((r) => r.pass).length;
console.log(`\n${pass}/${results.length} passed · ${lap()}`);
process.exit(pass === results.length ? 0 : 1);
