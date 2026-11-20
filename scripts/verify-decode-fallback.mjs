// 폰 영상(HEVC·10비트 HDR) 내보내기: 이 PC 가 원본을 못 푸는 경우(윈도우)를 흉내 내 H.264 사본으로 바꿔 내보내는지 본다(2026-11-20 윈도우 팀원 「내보내기가 안 된다」).
// 1) 원본 그대로 2) 못 푸는 PC 흉내(__pbcutNoDecode) — 둘 다 내보내지고, 길이가 맞고, 화면이 검지 않으며, 두 결과의 밝기가 비슷해야 한다(HDR 톤매핑이 너무 어둡거나 하얗지 않게)
// 사용: node scripts/verify-decode-fallback.mjs <폰영상.pbedit>
import { _electron as electron } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { launchOpts, vbin } from './lib/env.mjs';
const [pbedit] = process.argv.slice(2);
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
await win.waitForSelector('.app');
await win.evaluate((p) => window.__hanra.openPath(p), pbedit);
const luma = (f) => {
  const s = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-ss', '3', '-i', f, '-frames:v', '1', '-vf', 'scale=64:-2,signalstats,metadata=print', '-f', 'null', '-']).stderr.toString();
  return Number((s.match(/YAVG=([\d.]+)/) || [])[1] ?? -1);
};
const probe = (f) => JSON.parse(execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', f]).toString());
let ok = 0;
const lum = [];
for (const [name, nodec] of [['원본 그대로', false], ['원본을 못 푸는 PC → H.264 사본', true]]) {
  const out = join(tmpdir(), `pbcut-dec-${Date.now()}.mp4`);
  const r = await win.evaluate(async ({ out, nodec }) => {
    globalThis.__pbcutNoDecode = nodec;
    const h = window.__hanra;
    const phases = new Set();
    try {
      await h.exportProject(h.useEditor.getState().project, { path: out, width: 540, height: 960, fps: 30, bitrate: 4e6, loudnorm: true, range: { a: 0, b: 6 } }, (p) => phases.add(p.phase.replace(/\d.*$/, '')), new AbortController().signal);
      return { r: 'ok', phases: [...phases] };
    } catch (e) {
      return { r: String(e.message), phases: [...phases] };
    }
  }, { out, nodec });
  let dur = 0;
  let y = -1;
  let audio = false;
  if (r.r === 'ok') {
    const j = probe(out);
    dur = +j.format.duration;
    audio = j.streams.some((s) => s.codec_type === 'audio');
    y = luma(out);
  }
  lum.push(y);
  const usedCopy = r.phases.some((p) => p.includes('내보내기용 사본'));
  const pass = r.r === 'ok' && Math.abs(dur - 6) < 0.2 && audio && y > 20 && (!nodec || usedCopy);
  ok += pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${r.r} · 길이 ${dur.toFixed(2)}s · 소리 ${audio ? '있음' : '없음'} · 밝기 ${y.toFixed(0)} · 사본 ${usedCopy ? '씀' : '안 씀'}`);
}
const near = lum[0] > 0 && lum[1] > 0 && Math.abs(lum[0] - lum[1]) < 30;
ok += near;
console.log(`${near ? 'PASS' : 'FAIL'} 두 결과 밝기 차이 ${Math.abs(lum[0] - lum[1]).toFixed(0)} (<30)`);
await app.close();
console.log(`${ok}/3 passed`);
process.exit(ok === 3 ? 0 : 1);
