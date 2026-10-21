// 내보내기 소리 경로 3가지: 기본(AAC 256k) · 윈도우처럼 192k 까지만 · AAC 인코더 없음(ffmpeg 로 붙이기)
// 각각 내보낸 파일에 소리 트랙이 있고, 길이가 맞고, 실제로 소리가 나는지(무음 아님) 본다.
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { root, launchOpts, vbin } from './lib/env.mjs';
const [pbedit] = process.argv.slice(2);
const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
await win.waitForSelector('.app');
await win.evaluate((p) => window.__hanra.openPath(p), pbedit);
const probe = (f) => execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,bit_rate:format=duration', '-of', 'json', f]).toString();
const vol = (f) => (execFileSync(vbin('ffmpeg'), ['-hide_banner', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString() + '') || '';
let ok = 0;
const cases = [['기본', null], ['윈도우형(≤192k)', [192_000, 160_000, 128_000]], ['AAC 없음 → ffmpeg', []]];
for (const [name, rates] of cases) {
  const out = join(tmpdir(), `pbcut-audio-${Date.now()}.mp4`);
  const r = await win.evaluate(async ({ out, rates }) => {
    globalThis.__pbcutAacRates = rates ?? undefined;
    const h = window.__hanra;
    try {
      await h.exportProject(h.useEditor.getState().project, { path: out, width: 540, height: 960, fps: 30, bitrate: 4e6, loudnorm: true, range: { a: 0, b: 8 } }, () => {}, new AbortController().signal);
      return 'ok';
    } catch (e) {
      return String(e.message);
    }
  }, { out, rates });
  let info = {};
  let mean = -99;
  if (r === 'ok') {
    info = JSON.parse(probe(out));
    const v = execFileSync('/bin/sh', ['-c', `"${vbin('ffmpeg')}" -hide_banner -i "${out}" -af volumedetect -f null - 2>&1 | grep mean_volume`]).toString();
    mean = +(v.match(/mean_volume: (-?[\d.]+)/)?.[1] ?? -99);
  }
  const a = info.streams?.find((x) => x.codec_type === 'audio');
  const dur = +(info.format?.duration ?? 0);
  const pass = r === 'ok' && a?.codec_name === 'aac' && Math.abs(dur - 8) < 0.2 && mean > -50;
  ok += pass;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${r} · 소리 ${a?.codec_name ?? '없음'} ${a?.bit_rate ? Math.round(a.bit_rate / 1000) + 'kbps' : ''} · 길이 ${dur.toFixed(2)}s · 평균 음량 ${mean}dB`);
}
await app.close();
console.log(`${ok}/${cases.length} passed`);
process.exit(ok === cases.length ? 0 : 1);
