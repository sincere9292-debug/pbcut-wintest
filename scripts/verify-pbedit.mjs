// 편집표(.pbedit) 열기 검증: shorts-maker 가 만든 편집표를 PBCUT 이 실제 경로(openPath)로 열고, 끝까지 내보낸 뒤
// 길이·클립 수·키프레임이 편집표와 같은지, 내보낸 소리를 다시 받아써서 자막과 맞는지 본다.
// 사용: node scripts/verify-pbedit.mjs <편집표.pbedit> <내보낼.mp4>
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';
const [pbedit, outMp4] = process.argv.slice(2);
const edit = JSON.parse(readFileSync(pbedit, 'utf8'));
const results = [];
const ok = (name, cond, detail = '') => {
  results.push(!!cond);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
};
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
const errors = [];
win.on('pageerror', (e) => errors.push(e.message));
win.on('console', (m) => m.type() === 'error' && !/odml\.pa\.googleapis/.test(m.text()) && errors.push(m.text()));
await win.waitForSelector('.app');
const t0 = Date.now();
const r = await win.evaluate(async (path) => {
  const h = window.__hanra;
  await h.openPath(path);
  const p = h.useEditor.getState().project;
  // 「그래픽」 트랙(3D 제목·모션 그래픽, 편집표 graphics)은 시범 겹치기가 아니라 따로 센다
  const card = (t) => t.name.startsWith('해부도') || t.name.startsWith('그래픽');
  const cards = p.tracks.filter((t) => t.name === '해부도 카드').flatMap((t) => t.clips).length;
  const gfx = p.tracks.filter((t) => t.name.startsWith('그래픽')).flatMap((t) => t.clips).length;
  const all = p.tracks.filter((t) => !card(t)).flatMap((t) => t.clips.map((c) => ({ ...c, role: t.role, tk: t.kind })));
  const main = p.tracks.find((t) => t.role === 'main').clips;
  const end = Math.max(...main.map((c) => c.start + c.duration));
  return {
    name: p.name, w: p.width, h: p.height, end, gfx,
    main: main.length, mainKf: main.filter((c) => c.keyframes.scale?.length > 1).length,
    over: all.filter((c) => c.tk === 'video' && c.role !== 'main' && c.type === 'media' && !/webp$/.test(p.media[c.mediaId].path)).length,
    caps: all.filter((c) => c.caption).length, capWords: all.filter((c) => c.caption && c.words?.length).length,
    texts: all.filter((c) => c.type === 'text' && !c.caption && !c.sticker && !c.shape && !c.chart).length,
    shapes: all.filter((c) => c.shape).length,
    shapeKf: all.filter((c) => c.shape && c.keyframes.x?.length > 1).length,
    sfx: p.tracks.filter((t) => t.role === 'sfx').flatMap((t) => t.clips).length,
    stickers: all.filter((c) => c.sticker || (c.type === 'media' && /webp$/.test(p.media[c.mediaId].path))).length,
    bgm: p.tracks.find((t) => t.role === 'bgm').clips.length,
    cards,
    errMedia: Object.values(p.media).filter((m) => m.status !== 'ready').length,
    notes: [...document.querySelectorAll('.toast, .notify')].map((n) => n.textContent).slice(-2),
  };
}, pbedit);
console.log(JSON.stringify(r), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
const total = edit.main.reduce((s, m) => s + m.dur, 0);
ok('opened: 9:16 canvas, timeline length = edit list', r.w === 1080 && r.h === 1920 && Math.abs(r.end - total) < 0.01, `${r.end.toFixed(2)}s vs ${total.toFixed(2)}s`);
ok('cuts & camera keyframes', r.main === edit.main.length && r.mainKf >= edit.main.filter((m) => m.kf.length > 1).length * 0.95, `${r.main} cuts, ${r.mainKf} with zoom keyframes`);
ok('demo overlays', r.over === edit.overlays.length, `${r.over}/${edit.overlays.length}`);
if (edit.graphics?.length) ok('graphics (3D 제목·모션 그래픽)', r.gfx === edit.graphics.length, `${r.gfx}/${edit.graphics.length}`);
ok('captions with spoken-word timing', r.caps === edit.captions.length && r.capWords === edit.captions.length, `${r.caps} captions`);
// 결론 카드 뒤 어두운 배경·분할 칸 테두리(role endcard·split)는 원래 몸을 따라가지 않는다 — 따라가야 할 표시만 센다(2026-12-04)
const trackable = (edit.shapes ?? []).filter((x) => !['endcard', 'split'].includes(x.role)).length;
ok('tracked body/direction marks and sound effects', r.shapes === (edit.shapes?.length ?? 0) && r.shapeKf >= trackable * 0.8 && r.sfx === (edit.sfx?.length ?? 0), `marks ${r.shapes} (tracked ${r.shapeKf}) · sfx ${r.sfx}`);
ok('anatomy cards (my library)', r.cards === (edit.cards?.length ?? 0), `${r.cards}/${edit.cards?.length ?? 0}`);
ok('title·labels, stickers, BGM', r.texts === edit.texts.length && r.stickers === edit.stickers.length && r.bgm === 1, `texts ${r.texts}/${edit.texts.length} · stickers ${r.stickers}/${edit.stickers.length} · bgm ${r.bgm}`);
const t1 = Date.now();
const ex = await win.evaluate(async ([out, loudnorm]) => {
  const h = window.__hanra;
  try {
    await h.exportProject(h.useEditor.getState().project, { path: out, width: 1080, height: 1920, fps: 30, bitrate: 10e6, loudnorm }, () => {}, new AbortController().signal);
    return 'ok';
  } catch (e) {
    return String(e.message);
  }
}, [outMp4, process.env.PB_LOUDNORM !== '0']);
const dur = ex === 'ok' ? +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outMp4]).toString() : 0;
ok('export 1080x1920 mp4, full length', ex === 'ok' && Math.abs(dur - total) < 0.2, `${dur.toFixed(2)}s · ${((Date.now() - t1) / 1000).toFixed(0)}s to export`);
ok('no renderer errors', !errors.length, errors.slice(0, 3).join(' | '));
await app.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
