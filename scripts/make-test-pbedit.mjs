// CI 용 편집표: 사용자 촬영본 대신 합성 영상(talk_landscape = 테스트 화면 + 기계 음성)으로
// 컷·키프레임 확대·시연 겹치기·말자막·제목·스티커·도형(따라다님)·효과음·배경음악·전환까지 숏츠 편집표의 모든 부품을 넣는다.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lib/env.mjs';
const src = join(root, 'test-media', 'talk_landscape.mp4');
const kf = (d, s0, s1) => [{ t: 0, scale: s0, x: 0.5, y: 0.5 }, { t: d, scale: s1, x: 0.52, y: 0.48 }];
const main = [];
let t = 0;
for (const [inn, dur, tr] of [[0.0, 1.6, false], [1.8, 1.4, true], [3.4, 1.8, false], [5.4, 1.6, true]]) {
  main.push({ src, in: inn, dur, scale: 1.7, x: 0.5, y: 0.5, kf: kf(dur, 1.7, 1.8), ...(tr ? { transition: { type: 'dissolve', duration: 0.16 } } : {}) });
  t += dur;
}
const edit = {
  format: 'pbcut-edit', version: 1, name: 'ci_test', aspect: '9:16', fps: 30,
  main,
  overlays: [{ src, start: 2.0, in: 6.0, dur: 1.5, muted: true, scale: 1.2, x: 0.5, y: 0.5, kf: kf(1.5, 1.2, 1.26) }],
  texts: [
    { text: '윈도우 검사', start: 0, dur: t, preset: 'variety', color: '#ffffff', size: 0.052, anim: 'none', y: 0.115 },
    { text: '⭕ 바른 자세', start: 2.0, dur: 1.5, preset: 'variety', color: '#4dff73', size: 0.038, anim: 'pop', y: 0.635 },
  ],
  captions: [
    { start: 0.1, dur: 1.5, text: '안녕하세요 오늘은', words: [{ t0: 0, t1: 0.6, text: '안녕하세요' }, { t0: 0.6, t1: 1.4, text: '오늘은', emph: true }], preset: 'variety', size: 0.052, maxWidth: 0.72, y: 0.735 },
    { start: 1.7, dur: 1.6, text: '스쿼트 자세를', words: [{ t0: 0, t1: 0.8, text: '스쿼트' }, { t0: 0.8, t1: 1.5, text: '자세를' }], preset: 'variety', size: 0.052, maxWidth: 0.42, x: 0.27, y: 0.41 },
  ],
  stickers: [
    { kind: 'checkDraw', start: 2.1, dur: 1.2, size: 0.032, x: 0.74, y: 0.375 },
    { kind: 'arrowBounce', start: 3.5, dur: 1.2, size: 0.04, rot: -90, color: '#ff2d55', x: 0.3, y: 0.5 },
  ],
  shapes: [{ kind: 'circle', start: 4.0, dur: 1.5, x: 0.5, y: 0.55, spec: { w: 170, h: 170, fill: { type: 'none', color: '#ffffff' }, stroke: { color: '#ffd60a', width: 9, dash: 'dashed' }, draw: 0.45 }, kf: [{ t: 0, x: 0.5, y: 0.55 }, { t: 1.5, x: 0.55, y: 0.5 }] }],
  sfx: [{ id: 'pb-pop', start: 2.1, volume: 0.6 }, { id: 'pb-whoosh_short', start: 0, volume: 0.6 }],
  cards: [],
  bgm: { cat: 'beat', volume: 0.16, fadeOut: 1.5 }, ducking: true, loudnorm: true,
};
const out = join(root, 'test-media', 'ci_test.pbedit');
writeFileSync(out, JSON.stringify(edit, null, 1));
console.log(out, `${t.toFixed(1)}s`);
