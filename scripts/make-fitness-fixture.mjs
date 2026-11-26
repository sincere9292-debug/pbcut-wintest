// CI 용 운동 영상 재료(사용자 촬영본 없이): 저장소의 test-media/pro/face_front.mp4(사람) + 앱의 AI 목소리(Supertonic 3, 상업 이용 가능)로
// 「트레이너가 설명하다 말없이 시연하는」 원테이크를 흉내 낸 약 95초 세로 영상을 만든다 → test-media/fitness/ci_fitness.mp4
//  - 훅 질문 → 해결책 → 설명 → (말 없는 시연: 사람이 좌우로 크게 움직임) → 재촬영(같은 문장 두 번) → 잡담 → 결론
//  - 한 번 만들어 저장소에 넣어 둔다(윈도우 CI 는 이 파일을 그대로 쓴다)
// 사용: npm run build && node scripts/make-fitness-fixture.mjs
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

const out = join(root, 'test-media', 'fitness');
const tmp = join(out, '_tmp');
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const ff = (...a) => execFileSync(vbin('ffmpeg'), ['-v', 'error', '-y', ...a]);
// [말, 뒤 쉼(초), 쉼 동안 시연(사람이 움직임)?]
const LINES = [
  ['숄더 프레스 할 때 어깨가 아프다면?', 0.6],
  ['팔꿈치 각도 하나만 바꿔 보세요.', 0.6],
  ['잠깐만요 다시 할게요.', 1.2],
  ['대부분 팔꿈치를 옆으로 완전히 벌리고 밀어 올립니다.', 0.5],
  ['이렇게 하면 어깨 앞쪽이 끼어서 통증이 생기기 쉽습니다.', 5.5, true],
  ['팔꿈치를 몸 앞쪽으로 살짝 모아서 사십오도 정도로 내려 주세요.', 0.5],
  ['팔꿈치를 몸 앞쪽으로 살짝 모아서 사십오도 정도로 내려 주세요.', 0.6],
  ['그 상태에서 손목은 팔꿈치 바로 위에 두고 위로 밀어 올립니다.', 6.0, true],
  ['올릴 때 숨을 내쉬고 내릴 때 천천히 들이마시세요.', 0.6],
  ['허리가 꺾이지 않게 복부에 힘을 주는 것도 중요합니다.', 0.6],
  ['무게는 열두 번에서 열다섯 번 할 수 있는 정도로 시작하세요.', 5.5, true],
  ['반동을 쓰면 어깨에 무리가 가니까 천천히 내려 주세요.', 0.6],
  ['어깨가 귀 쪽으로 으쓱 올라가지 않게 아래로 눌러 주세요.', 0.6],
  ['오케이 됐어요.', 1.0],
  ['처음 하시는 분들은 가벼운 덤벨로 거울을 보면서 팔꿈치 위치부터 확인하세요.', 0.6],
  ['손목이 뒤로 꺾이면 무게가 손목에 실리니까 주먹을 곧게 세워 주세요.', 5.0, true],
  ['맨 위에서 팔꿈치를 완전히 잠그지 말고 살짝 굽힌 채로 멈춰 주세요.', 0.6],
  ['내려올 때는 덤벨이 귀 높이까지만 오면 충분합니다.', 0.6],
  ['어깨가 아픈 날에는 무게를 절반으로 줄이고 자세만 연습하세요.', 0.6],
  ['팔꿈치 각도와 손목 위치 두 가지만 기억하면 어깨 통증 없이 숄더 프레스를 할 수 있습니다.', 0.6],
  ['오늘부터 꼭 확인해 보세요.', 1.5],
];
const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
const win = await app.firstWindow();
await win.waitForSelector('.app');
const parts = [];
let t = 0;
const demos = [];
for (const [k, [txt, gap, demo]] of LINES.entries()) {
  const raw = await win.evaluate(([x, i]) => window.api.aiTts('fit-' + i, x, { lang: 'ko', voice: 'M1', speed: 1.05 }), [txt, k]);
  const wav = join(tmp, `l${k}.wav`);
  ff('-i', raw, '-ar', '48000', '-ac', '1', wav);
  const d = +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString();
  parts.push(wav);
  t += d;
  const sil = join(tmp, `s${k}.wav`);
  ff('-f', 'lavfi', '-i', `anoisesrc=d=${gap}:c=pink:r=48000:a=0.002`, '-ac', '1', sil); // 실내 소음(디지털 무음이 아님 — 실측 함정)
  parts.push(sil);
  if (demo) demos.push([t + 0.2, t + gap - 0.2]);
  t += gap;
}
await app.close();
writeFileSync(join(tmp, 'list.txt'), parts.map((p) => `file '${p}'`).join('\n'));
const voice = join(tmp, 'voice.wav');
ff('-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-c', 'copy', voice);
const total = t;
// 화면: face_front 를 반복(사람), 시연 구간은 사람이 화면 안에서 좌우로 크게 오가게(움직임)
const face = join(root, 'test-media', 'pro', 'face_front.mp4');
const xs = demos.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})*(170*sin(2*PI*(t-${a.toFixed(2)})/1.6))`).join('+') || '0';
ff('-stream_loop', '-1', '-i', face, '-i', voice, '-filter_complex',
  `color=c=0x2a2d33:s=720x1280:r=30:d=${total.toFixed(2)}[bg];[0:v]scale=600:600,setpts=PTS-STARTPTS[p];[bg][p]overlay=x='60+(${xs})':y='300+20*sin(t/3)':shortest=1[v]`,
  '-map', '[v]', '-map', '1:a', '-t', total.toFixed(2), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', join(out, 'ci_fitness.mp4'));
writeFileSync(join(out, 'ci_fitness.json'), JSON.stringify({ duration: +total.toFixed(2), demos, lines: LINES.map((l) => l[0]) }, null, 1));
rmSync(tmp, { recursive: true, force: true });
console.log('made', join(out, 'ci_fitness.mp4'), total.toFixed(1) + 's', existsSync(join(out, 'ci_fitness.mp4')));
