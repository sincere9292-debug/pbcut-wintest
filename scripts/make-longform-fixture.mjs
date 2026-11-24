// 롱폼 → 숏츠 검증용 「정답을 아는 긴 영상」을 만든다(맥에서 한 번만 — 결과 파일은 저장소에 넣어 윈도우 CI 가 다시 만들지 않는다).
//  - 주제가 분명히 다른 이야기 4개(스쿼트 / 김치찌개 / 노트북 리뷰 / 강아지 산책), 문장마다 앱의 AI 목소리(Supertonic 3, 상업 이용 가능)로 읽는다
//  - 각 이야기: 들어가는 말(군더더기) → 훅 질문 → 내용 → 중간 군말 → 결론. 문장 시각·이야기·훅 표시를 JSON 으로 같이 저장
//  - 화면: 이야기마다 배경색이 다르고, 얼굴 사진이 천천히 좌우로 움직인다(얼굴 따라가기 검사용). 640×360 · 작게 압축
// 실행: npm run build && node scripts/make-longform-fixture.mjs
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { root, launchOpts, vbin } from './lib/env.mjs';

export const STORIES = [
  {
    id: 'squat',
    name: '스쿼트',
    color: '0x2b4a6b',
    keywords: ['스쿼트', '무릎', '허벅지', '엉덩이', '발끝'],
    lines: [
      ['자, 그럼 첫 번째 이야기를 시작해 볼게요.', 'intro'],
      ['스쿼트할 때 무릎이 아픈 진짜 이유, 알고 계세요?', 'hook'],
      ['대부분은 무릎이 발끝보다 너무 앞으로 나가서 그렇습니다.'],
      ['스쿼트를 할 때는 엉덩이를 의자에 앉듯이 뒤로 빼 주세요.'],
      ['그러면 무게가 허벅지와 엉덩이로 고르게 나뉩니다.'],
      ['음, 그러니까 잠깐만요, 어디까지 얘기했죠?', 'filler'],
      ['발은 어깨 너비로 벌리고 발끝은 살짝 바깥을 향하게 두세요.'],
      ['내려갈 때 숨을 들이마시고 올라올 때 내쉬면 무릎 부담이 줄어요.'],
      ['처음에는 맨몸 스쿼트 열다섯 개를 세 세트만 해 보세요.'],
      ['거울을 옆에 두고 무릎 방향을 보면 스쿼트 자세가 금방 좋아집니다.'],
      ['허리가 굽으면 바로 멈추고 엉덩이 높이를 다시 맞추세요.'],
      ['결론은, 스쿼트는 무릎이 아니라 엉덩이로 앉는 운동이라는 겁니다.', 'end'],
    ],
  },
  {
    id: 'kimchi',
    name: '김치찌개',
    color: '0x7a3b22',
    keywords: ['김치', '찌개', '돼지고기', '두부', '국물'],
    lines: [
      ['이번에는 완전히 다른 얘기를 해 볼게요.', 'intro'],
      ['식당 김치찌개 맛이 집에서는 왜 안 날까요?', 'hook'],
      ['비결은 김치를 먼저 돼지고기와 함께 충분히 볶는 데 있습니다.'],
      ['잘 익은 신 김치를 한 컵 넣고 돼지고기 기름에 오 분쯤 볶아 주세요.'],
      ['김치가 투명해지면 쌀뜨물을 부어 찌개 국물을 만듭니다.'],
      ['어, 그게 뭐였더라, 아무튼 그렇습니다.', 'filler'],
      ['국물이 끓으면 고춧가루 한 숟갈과 다진 마늘을 넣어 주세요.'],
      ['두부는 마지막에 넣어야 김치찌개 국물에 부서지지 않아요.'],
      ['간은 김치 국물로 맞추면 소금 없이도 깊은 맛이 납니다.'],
      ['대파를 송송 썰어 올리고 찌개를 이 분만 더 끓이세요.'],
      ['남은 김치찌개는 다음 날 데우면 국물 맛이 더 진해집니다.'],
      ['결론은, 김치찌개는 김치와 돼지고기를 오래 볶는 게 전부라는 거예요.', 'end'],
    ],
  },
  {
    id: 'laptop',
    name: '노트북 리뷰',
    color: '0x2f2f3a',
    keywords: ['노트북', '배터리', '키보드', '화면', '충전'],
    lines: [
      ['다음은 요즘 많이 물어보시는 주제입니다.', 'intro'],
      ['이 노트북, 배터리가 정말 스무 시간이나 갈까요?', 'hook'],
      ['직접 써 보니 영상 재생으로 노트북 배터리가 열여덟 시간 갔습니다.'],
      ['화면은 밝기가 충분해서 카페 창가에서도 잘 보였어요.'],
      ['키보드는 깊이가 얕지만 오래 쳐도 손목이 편했습니다.'],
      ['음, 이건 잠깐 넘어갈게요.', 'filler'],
      ['무게는 일 점 이 킬로그램이라 가방에 넣어도 부담이 없어요.'],
      ['충전기는 작은 편이고 삼십 분 충전으로 절반이 찹니다.'],
      ['아쉬운 점은 노트북 단자가 두 개뿐이라 허브가 필요하다는 거예요.'],
      ['화면 테두리가 얇아서 영상 볼 때 몰입감이 좋았습니다.'],
      ['가격을 생각하면 이 노트북은 배터리 하나로 충분히 값을 합니다.'],
      ['결론은, 배터리와 무게가 중요하면 이 노트북을 추천한다는 겁니다.', 'end'],
    ],
  },
  {
    id: 'dog',
    name: '강아지 산책',
    color: '0x3d5a2a',
    keywords: ['강아지', '산책', '목줄', '냄새', '간식'],
    lines: [
      ['마지막 이야기로 넘어가 볼게요.', 'intro'],
      ['강아지가 산책 중에 자꾸 멈춰 서는 이유, 아세요?', 'hook'],
      ['강아지에게 냄새 맡기는 산책의 가장 중요한 일입니다.'],
      ['냄새를 맡으며 동네 소식을 읽는 거라 억지로 당기면 스트레스를 받아요.'],
      ['목줄은 짧게 잡기보다 일 미터 반쯤 여유를 주세요.'],
      ['그, 뭐라고 해야 하나, 아무튼요.', 'filler'],
      ['강아지가 옆에서 잘 걸으면 작은 간식으로 바로 칭찬해 주세요.'],
      ['여름에는 아스팔트가 뜨거우니 해 진 뒤에 산책을 나가세요.'],
      ['산책이 끝나면 발바닥을 닦고 강아지에게 물을 충분히 주세요.'],
      ['하루 두 번, 이십 분씩만 걸어도 강아지가 훨씬 차분해집니다.'],
      ['목줄을 당기는 습관은 멈춰 서서 기다리면 금방 고쳐져요.'],
      ['결론은, 강아지 산책은 걷기보다 냄새 맡는 시간이라는 겁니다.', 'end'],
    ],
  },
];

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('make-longform-fixture.mjs');
if (isMain) {
  const fx = join(root, 'test-media', 'longform');
  const tmp = join(fx, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const FF = vbin('ffmpeg');
  const ff = (...a) => execFileSync(FF, ['-v', 'error', '-y', ...a]);
  const dur = (f) => +execFileSync(vbin('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();

  const app = await electron.launch(launchOpts({ env: { ...process.env, PBCUT_NO_UPDATE_CHECK: '1' } }));
  const win = await app.firstWindow();
  await win.waitForSelector('.app');
  const lines = STORIES.flatMap((s) => s.lines.map(([text, kind]) => ({ text, kind: kind ?? 'body', story: s.id })));
  const wavs = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = await win.evaluate(([t, i]) => window.api.aiTts('fx-' + i, t, { lang: 'ko', voice: 'M1', speed: 1.05 }), [lines[i].text, i]);
    // 앞뒤 무음을 잘라 문장 시각을 정확히(-50dB)
    const w = join(tmp, `s${String(i).padStart(2, '0')}.wav`);
    ff('-i', raw, '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse', '-ac', '1', '-ar', '24000', w);
    wavs.push(w);
    process.stdout.write('.');
  }
  await app.close();
  console.log();
  // 문장 사이 0.5초, 이야기 사이 1.2초, 맨 앞 0.6초
  const sents = [];
  const parts = [];
  let t = 0.6;
  parts.push({ sil: 0.6 });
  for (let i = 0; i < lines.length; i++) {
    const d = dur(wavs[i]);
    const text = lines[i].text;
    // 단어 시각: 글자 수 비례(받아쓰기 단어 시각 흉내)
    const ws = text.split(' ');
    const total = ws.reduce((s, w) => s + w.length, 0);
    let acc = 0;
    const words = ws.map((w) => {
      const a = t + (acc / total) * d;
      acc += w.length;
      return { t0: +a.toFixed(3), t1: +(t + (acc / total) * d).toFixed(3), text: w };
    });
    sents.push({ i, t0: +t.toFixed(3), t1: +(t + d).toFixed(3), text, story: lines[i].story, kind: lines[i].kind, words });
    parts.push({ wav: wavs[i] });
    t += d;
    const gap = i + 1 < lines.length && lines[i + 1].story !== lines[i].story ? 1.2 : 0.5;
    parts.push({ sil: i + 1 < lines.length ? gap : 0.8 });
    t += i + 1 < lines.length ? gap : 0.8;
  }
  const total = t;
  // 소리 이어 붙이기
  const inputs = [];
  const labels = [];
  parts.forEach((p, k) => {
    if (p.wav) inputs.push('-i', p.wav);
    else inputs.push('-f', 'lavfi', '-t', String(p.sil), '-i', 'anullsrc=r=24000:cl=mono');
    labels.push(`[${k}:a]`);
  });
  const audio = join(tmp, 'all.wav');
  ff(...inputs, '-filter_complex', `${labels.join('')}concat=n=${parts.length}:v=0:a=1[a]`, '-map', '[a]', audio);
  // 화면: 이야기마다 배경색, 얼굴 사진이 좌우로 천천히
  const bounds = STORIES.map((s) => {
    const ss = sents.filter((x) => x.story === s.id);
    return { a: Math.max(0, ss[0].t0 - 0.6), b: ss[ss.length - 1].t1 + 0.6, color: s.color };
  });
  const face = join(root, 'test-media', 'pro', 'face.png');
  const boxes = bounds.map((b, k) => `drawbox=x=0:y=0:w=iw:h=ih:color=${STORIES[k].color}:t=fill:enable='between(t,${b.a.toFixed(2)},${(k + 1 < bounds.length ? bounds[k + 1].a : total + 1).toFixed(2)})'`).join(',');
  const out = join(fx, 'story4.mp4');
  ff('-f', 'lavfi', '-i', `color=c=0x404040:s=640x360:r=15:d=${total.toFixed(2)}`, '-i', face, '-i', audio, '-filter_complex', `[0]${boxes}[bg];[1]scale=150:150[f];[bg][f]overlay=x='245+150*sin(t/6)':y=95[v]`, '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '34', '-g', '150', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '40k', '-ac', '1', '-movflags', '+faststart', '-shortest', out);
  writeFileSync(join(fx, 'story4.json'), JSON.stringify({ note: 'make-longform-fixture.mjs 가 만든 정답(문장 시각·이야기·훅). 음성: Supertonic 3 AI 목소리', duration: +total.toFixed(3), stories: STORIES.map((s) => ({ id: s.id, name: s.name, keywords: s.keywords })), sentences: sents }, null, 1));
  rmSync(tmp, { recursive: true, force: true });
  console.log('완료', out, total.toFixed(1) + '초', sents.length + '문장');
}
