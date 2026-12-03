// 3D 제목(Blender)·모션 그래픽(HyperFrames) 검증 — 실제 앱(out/)을 띄워 그대로 만든다.
//  1) Blender 등장 움직임 10가지(겉모습 4가지 돌아가며)를 한 번씩: 투명(모서리 알파 0)·글자 불투명·프레임 수·움직임(프레임이 다 같지 않음)·걸린 시간
//  2) 모션 그래픽 템플릿 10개(PBCUT 안 그리기) + HyperFrames CLI 정확 렌더 2개: 같은 검사
//  3) 편집표(.pbedit)에 graphics(3D 제목 + 모션 그래픽 2개) → 「그래픽」 트랙에 투명 클립 3개
//  4) 짧게 내보내기(4초) → 그래픽 밖 모서리가 원본 영상 그대로(검게 덮이지 않음) + 접촉 시트(사람 눈 확인용)
//  5) Blender 가 없다고 치고(PBCUT_BLENDER=none) 같은 편집표 → 오류 없이 3D 제목은 글자 클립으로 대신
// 사용: node scripts/verify-graphics.mjs [--quick] [--tpl=id,id]   (--quick: Blender 3개·템플릿 4개만, --tpl: 그 템플릿만)
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { cpus, loadavg } from 'node:os';
import { root, launchOpts, vbin } from './lib/env.mjs';

const QUICK = process.argv.includes('--quick');
const OUT = join(root, 'scripts', 'out', 'graphics');
mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, cond, detail = '') => {
  results.push(!!cond);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};

/** 투명 WebM 을 알파째 풀어(libvpx-vp9 디코더 — 기본 디코더는 알파를 버린다) 작게 줄인 RGBA 프레임들 */
function analyze(webm) {
  const w = 160;
  const probe = execFileSync(vbin('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', webm]).toString().trim().split(',').map(Number);
  const h = Math.round((w * probe[1]) / probe[0]);
  const r = spawnSync(vbin('ffmpeg'), ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', webm, '-vf', `scale=${w}:${h}:flags=area,format=rgba`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
  const buf = r.stdout;
  const fsz = w * h * 4;
  const n = Math.floor(buf.length / fsz);
  let cornerMax = 0;
  let opaqueFrames = 0;
  let maxCover = 0;
  const hashes = new Set();
  for (let f = 0; f < n; f++) {
    const fr = buf.subarray(f * fsz, (f + 1) * fsz);
    hashes.add(createHash('md5').update(fr).digest('hex'));
    for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [1, 1], [w - 2, h - 2]]) cornerMax = Math.max(cornerMax, fr[(y * w + x) * 4 + 3]);
    let opaque = 0;
    for (let i = 3; i < fr.length; i += 4) if (fr[i] >= 250) opaque++;
    maxCover = Math.max(maxCover, opaque / (w * h));
    if (opaque > 4) opaqueFrames++;
  }
  return { n, w: probe[0], h: probe[1], cornerMax, opaqueFrames, maxCover, distinct: hashes.size };
}

function checkClip(label, r, minFrames, { wipe = false } = {}) {
  const a = analyze(r.path);
  // 장면 전환 와이프는 중간에 화면을 다 덮는 것이 정상 → 모서리 검사 대신 「처음·끝은 비고 가운데는 덮는다」
  const alphaOk = wipe ? a.maxCover > 0.9 : a.cornerMax <= 8;
  ok(`${label}: transparent bg + opaque content + animates`, alphaOk && a.opaqueFrames >= a.n * 0.4 && a.distinct >= Math.min(10, a.n / 3) && a.n >= minFrames, `${a.w}x${a.h} ${a.n}f · corner α max ${a.cornerMax} · opaque frames ${a.opaqueFrames} · distinct ${a.distinct} · ${(r.ms / 1000).toFixed(1)}s ${r.cached ? '(cache)' : ''} · ${r.engine}`);
  return a;
}

// ---------- 1~4: Blender 있음 ----------
let app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
let win = await app.firstWindow();
const errors = [];
const watch = (w) => {
  w.on('pageerror', (e) => errors.push(e.message));
  w.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis|Autofill/.test(m.text()) && errors.push(m.text()));
};
watch(win);
await win.waitForSelector('.app');
const st = await win.evaluate(() => window.api.gfxStatus(true));
console.log('blender', st.blender, 'hyperframes', st.hyperframes);
ok('Blender found & HyperFrames CLI found (this mac)', !!st.blender.path && !!st.hyperframes.path, `${st.blender.version} · ${st.hyperframes.version}`);
ok('catalog: 4 looks, 10 animations, 10 templates', st.looks.length === 4 && st.anims.length >= 8 && st.anims.length <= 12 && st.templates.length >= 8, `${st.looks.length}/${st.anims.length}/${st.templates.length}`);
// 탭 UI 가 뜨는지
await win.click('button[role=tab][title="3D·모션"]');
await win.waitForSelector('[data-testid=gfx-tab]');
ok('UI tab 「3D·모션」 renders (Blender ready, add buttons)', (await win.locator('[data-testid=title3d-add]').count()) === 1 && (await win.locator('[data-testid=blender-missing]').count()) === 0 && (await win.locator('[data-testid=hf-add]').count()) === 1);

const anims = QUICK ? st.anims.slice(0, 3) : st.anims;
const looks = st.looks.map((l) => l.id);
const times = [];
for (let i = 0; i < anims.length; i++) {
  const a = anims[i];
  const r = await win.evaluate((o) => window.api.gfxTitle3d('v-t3d', o), { text: i % 2 ? '하체 루틴 끝판왕' : 'PB 스쿼트 100kg', look: looks[i % looks.length], anim: a.id, aspect: '9:16', dur: 2, nocache: true });
  times.push(r.ms);
  checkClip(`Blender ${a.name}(${looks[i % looks.length]})`, r, 60);
}
const avg = times.reduce((s, x) => s + x, 0) / times.length;
// 시간 검사: 다른 무거운 작업이 CPU 를 꽉 채우고 있으면(부하 평균 > 코어 수) 잰 값이 의미 없다 → 숫자만 남기고 판정은 건너뛴다
const busy = loadavg()[0] > cpus().length;
const tmsg = `avg ${(avg / 1000).toFixed(1)}s · max ${(Math.max(...times) / 1000).toFixed(1)}s · load ${loadavg()[0].toFixed(1)}/${cpus().length} cores`;
if (busy) console.log(`INFO Blender render time not judged (machine busy) :: ${tmsg}`);
else ok('Blender 2s title render time under 30s (1080x1920, 16 samples)', Math.max(...times) < 30000, tmsg);
// 캐시: 같은 값이면 바로
const cA = await win.evaluate((o) => window.api.gfxTitle3d('v-t3d', o), { text: '캐시 확인', look: 'chrome', anim: 'spin_in', aspect: '16:9', dur: 1.5 });
const cB = await win.evaluate((o) => window.api.gfxTitle3d('v-t3d', o), { text: '캐시 확인', look: 'chrome', anim: 'spin_in', aspect: '16:9', dur: 1.5 });
ok('cache by params hash (2nd call instant) + 16:9 output', cB.cached && cB.path === cA.path && analyze(cA.path).w === 1920, `${(cA.ms / 1000).toFixed(1)}s → cached`);
// 취소
const cancel = await win.evaluate(async () => {
  const p = window.api.gfxTitle3d('v-cancel', { text: '취소 시험', look: 'neon', anim: 'orbit', dur: 4, nocache: true }).then(() => 'done', (e) => String(e.message));
  await new Promise((r) => setTimeout(r, 4000));
  await window.api.gfxCancel('v-cancel');
  return p;
});
ok('cancel stops Blender render', /취소/.test(cancel), cancel.slice(0, 80));

// ---------- 2: 모션 그래픽 ----------
const only = process.argv.find((a) => a.startsWith('--tpl='))?.slice(6).split(',');
const tpls = only ? st.templates.filter((t) => only.includes(t.id)) : QUICK ? st.templates.slice(0, 4) : st.templates;
for (const t of tpls) {
  const r = await win.evaluate((o) => window.api.gfxHyperframes('v-hf', o), { template: t.id, aspect: '9:16', engine: 'builtin', nocache: true });
  checkClip(`template ${t.name} (builtin)`, r, Math.round(t.dur * 30) - 1, { wipe: t.id === 'wipe_transition' });
}
for (const id of ['hook_title', 'lower_third']) {
  const r = await win.evaluate((o) => window.api.gfxHyperframes('v-hfc', o), { template: id, aspect: '16:9', engine: 'cli', nocache: true });
  checkClip(`template ${id} (HyperFrames CLI exact, 16:9)`, r, 60);
}

// ---------- 3: 편집표 ----------
const base = join(root, 'test-media', 'vertical.mp4');
const pbedit = {
  format: 'pbcut-edit', version: 1, name: 'graphics-test', aspect: '9:16',
  main: [{ src: base, in: 0, dur: 6 }],
  graphics: [
    { kind: 'title3d', text: '하체 루틴 끝판왕', preset: 'gold', anim: 'zoom_punch', start: 0.2, dur: 2 },
    { kind: 'hyperframes', template: 'lower_third', params: { text: '정성현 트레이너', text2: '피지컬뷰티 청라' }, start: 3.0, dur: 3 },
    { kind: 'hyperframes', template: 'count_up', params: { number: '120', unit: 'kg', text: '데드리프트' }, start: 2.3, dur: 2.5 },
  ],
};
const pbPath = join(OUT, 'graphics-test.pbedit');
writeFileSync(pbPath, JSON.stringify(pbedit, null, 1));
const imp = async (w) =>
  w.evaluate(async (path) => {
    const h = window.__hanra;
    try {
      await h.openPath(path);
    } catch (e) {
      return { error: String(e.message) };
    }
    const p = h.useEditor.getState().project;
    const g = p.tracks.filter((t) => t.name.startsWith('그래픽') && t.kind === 'video').flatMap((t) => t.clips);
    const fb = p.tracks.filter((t) => t.name === '그래픽(대체 글자)').flatMap((t) => t.clips);
    return { g: g.map((c) => ({ start: c.start, dur: c.duration, path: p.media[c.mediaId]?.path, ready: p.media[c.mediaId]?.status })), fb: fb.map((c) => ({ start: c.start, dur: c.duration, text: c.text })), top: p.tracks[0].name };
  }, pbPath);
const r3 = await imp(win);
console.log(JSON.stringify(r3));
ok('.pbedit graphics → 3 transparent clips on 「그래픽」 track (top), timed as written', !r3.error && r3.g.length === 3 && r3.fb.length === 0 && r3.g.every((c) => c.ready === 'ready' && /\.webm$/.test(c.path)) && r3.g.some((c) => Math.abs(c.start - 0.2) < 0.01 && Math.abs(c.dur - 2) < 0.05) && r3.top.startsWith('그래픽'), r3.error ?? `${r3.g.length} clips · top track ${r3.top}`);

// 미리보기: 그래픽이 있는 시각에 미리보기 화면 모서리가 원본(검정 덮개 아님)
const pv = await win.evaluate(async () => {
  const h = window.__hanra;
  h.useEditor.getState().setTime(1.5);
  await new Promise((r) => setTimeout(r, 1500));
  const cv = document.querySelector('.preview canvas, canvas');
  const ctx = cv.getContext('2d');
  const d = ctx.getImageData(2, 2, 1, 1).data;
  const m = ctx.getImageData(cv.width / 2, cv.height * 0.45, 1, 1).data;
  return { corner: [...d], mid: [...m], w: cv.width };
});
console.log('preview', JSON.stringify(pv));

// ---------- 4: 내보내기 + 접촉 시트 ----------
const mp4 = join(OUT, 'graphics-export.mp4');
const ex = await win.evaluate(async (out) => {
  const h = window.__hanra;
  try {
    await h.exportProject(h.useEditor.getState().project, { path: out, width: 1080, height: 1920, fps: 30, bitrate: 10e6, loudnorm: false }, () => {}, new AbortController().signal);
    return 'ok';
  } catch (e) {
    return String(e.message);
  }
}, mp4);
const dur = ex === 'ok' ? +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString() : 0;
ok('export mp4 with graphics', ex === 'ok' && Math.abs(dur - 6) < 0.2, ex === 'ok' ? `${dur.toFixed(2)}s` : ex);
if (ex === 'ok') {
  // 1.5초(3D 제목 위)의 모서리 = 원본 영상의 같은 시각 모서리(투명이 살아 있으면 같다, 검게 덮이면 다르다)
  const px = (file, t) => spawnSync(vbin('ffmpeg'), ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=40:40:20:20,scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 }).stdout;
  const a = px(mp4, 1.5);
  const b = px(base, 1.5);
  const diff = Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));
  ok('export keeps transparency (corner under graphic = source video, not black)', diff < 24 && a[0] + a[1] + a[2] > 30, `export ${[...a]} vs source ${[...b]}`);
  const sheet = join(OUT, 'graphics-contact.png');
  execFileSync(vbin('ffmpeg'), ['-v', 'error', '-y', '-i', mp4, '-vf', "select='eq(n\\,9)+eq(n\\,24)+eq(n\\,45)+eq(n\\,60)+eq(n\\,90)+eq(n\\,120)+eq(n\\,150)+eq(n\\,170)',scale=270:480,tile=8x1", '-frames:v', '1', '-fps_mode', 'vfr', sheet]);
  ok('contact sheet written', existsSync(sheet) && statSync(sheet).size > 10000, sheet);
}
ok('no renderer errors (run 1)', !errors.length, errors.slice(0, 3).join(' | '));
await app.close();

// ---------- 5: Blender 없음 → 대체 ----------
errors.length = 0;
app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1', PBCUT_BLENDER: 'none', PBCUT_HYPERFRAMES: 'none' } }));
win = await app.firstWindow();
watch(win);
await win.waitForSelector('.app');
const st2 = await win.evaluate(() => window.api.gfxStatus(true));
await win.click('button[role=tab][title="3D·모션"]');
await win.waitForSelector('[data-testid=gfx-tab]');
ok('Blender missing → friendly install guide shown, add button disabled', !st2.blender.path && (await win.locator('[data-testid=blender-missing]').count()) === 1 && (await win.locator('[data-testid=title3d-add]').isDisabled()) && (await win.locator('[data-testid=hf-missing]').count()) === 1);
const pb2 = { ...pbedit, graphics: [...pbedit.graphics, { kind: 'hyperframes', folder: join(OUT, 'no-such-hf-project'), start: 4, dur: 1.5 }] };
const pbPath2 = join(OUT, 'graphics-test-noblender.pbedit');
writeFileSync(pbPath2, JSON.stringify(pb2, null, 1));
const r5 = await win.evaluate(async (path) => {
  const h = window.__hanra;
  try {
    await h.openPath(path);
  } catch (e) {
    return { error: String(e.message) };
  }
  const p = h.useEditor.getState().project;
  return {
    g: p.tracks.filter((t) => t.name.startsWith('그래픽') && t.kind === 'video').flatMap((t) => t.clips).length,
    fb: p.tracks.filter((t) => t.name === '그래픽(대체 글자)').flatMap((t) => t.clips).map((c) => c.text),
    main: p.tracks.find((t) => t.role === 'main').clips.length,
  };
}, pbPath2);
console.log(JSON.stringify(r5));
ok('Blender missing: import still succeeds, title → animated text fallback, templates still render', !r5.error && r5.main === 1 && r5.g === 2 && r5.fb.includes('하체 루틴 끝판왕'), r5.error ?? `graphics ${r5.g} · fallback ${JSON.stringify(r5.fb)}`);
ok('no renderer errors (run 2)', !errors.length, errors.slice(0, 3).join(' | '));
await app.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
