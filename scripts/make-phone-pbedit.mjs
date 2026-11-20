// 폰 촬영본(아이폰 HDR HEVC 10비트·갤럭시 HEVC 8비트, 한글 폴더·파일명)으로 같은 편집표를 만든다 — 윈도우 내보내기 실패 재현용(2026-11-20)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lib/env.mjs';
const base = JSON.parse(readFileSync(join(root, 'test-media', 'ci_test.pbedit'), 'utf8'));
for (const [name, file] of [['phone_hdr', '아이폰_HDR.mov'], ['phone_hevc', '갤럭시_HEVC.mp4']]) {
  const src = join(root, 'test-media', '폰영상', file);
  const e = JSON.parse(JSON.stringify(base));
  e.name = name;
  for (const m of e.main) { m.src = src; m.in = Math.min(m.in, 7); }
  for (const o of e.overlays) { o.src = src; o.in = 1.0; }
  writeFileSync(join(root, 'test-media', name + '.pbedit'), JSON.stringify(e, null, 1));
  console.log(name, src);
}
