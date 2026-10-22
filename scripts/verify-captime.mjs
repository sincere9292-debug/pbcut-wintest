// 자동 자막 시각 검사: 설치본(또는 개발본)의 받아쓰기가 실제 목소리 시작·끝에 맞는가.
// 정답은 ffmpeg silencedetect 로 잰 말 구간. 단어가 말 구간 밖(무음)에서 시작하면 실패.
// 2026-10-22 사용자 신고: 맥은 맞는데 윈도우 설치본에서 자막이 목소리보다 먼저 떠 있음.
//   node scripts/verify-captime.mjs [영상]   (기본 test-media/speech_gaps.mp4)
import { _electron as electron } from 'playwright';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const media = process.argv[2] || join(root, 'test-media', 'speech_gaps.mp4');
const TOL = 0.35; // 단어 시작이 말 구간 앞뒤로 이만큼까지는 허용
let pass = 0, fail = 0;
const ok = (c, m) => (c ? (pass++, console.log('PASS', m)) : (fail++, console.log('FAIL', m)));

// 정답: 말 구간
const sd = spawnSync(vbin('ffmpeg'), ['-hide_banner', '-i', media, '-af', 'silencedetect=noise=-35dB:d=0.4', '-f', 'null', '-'], { encoding: 'utf8' });
const dur = +((sd.stderr.match(/Duration: (\d+):(\d+):([\d.]+)/) || []).slice(1).reduce((a, x) => a * 60 + +x, 0));
const sil = [];
let cur = null;
for (const l of sd.stderr.split(/\r?\n/)) {
  const s = l.match(/silence_start: ([\d.]+)/);
  const e = l.match(/silence_end: ([\d.]+)/);
  if (s) cur = +s[1];
  if (e && cur !== null) (sil.push([cur, +e[1]]), (cur = null));
}
if (cur !== null) sil.push([cur, dur]);
const speech = [];
let t = 0;
for (const [a, b] of sil) {
  if (a - t > 0.2) speech.push([t, a]);
  t = b;
}
if (dur - t > 0.2) speech.push([t, dur]);
console.log('말 구간', speech.map(([a, b]) => `${a.toFixed(2)}~${b.toFixed(2)}`).join(', '));

const app = await electron.launch(launchOpts());
const win = await app.firstWindow();
await win.waitForSelector('.app');
const t0 = Date.now();
const segs = await win.evaluate((p) => window.api.transcribe('captime', p, { language: 'ko', prompt: '피지컬뷰티짐 벤치프레스 운동 자세 설명' }), media);
console.log(`받아쓰기 ${((Date.now() - t0) / 1000).toFixed(1)}초, 문장 ${segs.length}`);
for (const s of segs) console.log(`  [${s.t0.toFixed(2)}~${s.t1.toFixed(2)}] ${s.text}  | ${s.words.map((w) => `${w.text}@${w.t0.toFixed(2)}`).join(' ')}`);
writeFileSync(join(root, 'test-media', 'out', `captime-${process.platform}-${basename(media)}.json`), JSON.stringify(segs, null, 1));
await app.close();

const words = segs.flatMap((s) => s.words);
ok(words.length >= 6, `단어 시각이 있다(${words.length}개)`);
const inSpeech = (x) => speech.some(([a, b]) => x >= a - TOL && x <= b + TOL);
const off = words.filter((w) => !inSpeech(w.t0));
ok(off.length === 0, `무음에서 시작하는 단어 없음${off.length ? ': ' + off.map((w) => `${w.text}@${w.t0.toFixed(2)}`).join(' ') : ''}`);
// 말 구간마다 첫 단어가 목소리 시작 근처에서 시작
for (const [a, b] of speech) {
  const first = words.filter((w) => w.t0 >= a - 1.5 && w.t0 <= b).sort((x, y) => x.t0 - y.t0)[0];
  ok(first && Math.abs(first.t0 - a) <= TOL, `말 시작 ${a.toFixed(2)} ↔ 첫 단어 ${first ? first.text + '@' + first.t0.toFixed(2) : '없음'}`);
}
// 단어 시각이 오르는 순서이고 서로 다르다(강조가 단어마다 옮겨 감)
const mono = words.every((w, i) => i === 0 || w.t0 >= words[i - 1].t0 - 0.05);
const distinct = new Set(words.map((w) => w.t0.toFixed(2))).size;
ok(mono && distinct >= words.length * 0.8, `단어 강조 시각이 단어마다 다르고 순서대로(${distinct}/${words.length})`);
ok(segs.every((s, i) => i === 0 || s.t0 >= segs[i - 1].t1 - 0.01), '문장끼리 시간이 겹치지 않음');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
