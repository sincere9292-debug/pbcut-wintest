"""검증용: 이미 받아쓰기·자세 추적을 마친 작업 폴더(analysis.json·track.json·원본)에서 「편집 판단」 단계만 다시 돌린다.
cli.cmd_make 의 3/6 단계와 같은 순서(자막 오타 검사 → 콘택트시트 → make_plan → 검증)로, AI 는 SHORTS_LLM 으로 고른다.
쓰는 곳: scripts/verify-ai-providers.mjs (엔진 폴더를 cwd 로, python plan-step.py <작업 폴더>)
출력 마지막 줄: {"ok":true,"sec":…,"backend":…,"models":[…]} (JSON)"""
import json
import os
import sys
import time

sys.path.insert(0, os.getcwd())
from shorts import cli, plan as P, proofread, sheets, styles as ST  # noqa: E402

job = os.path.abspath(sys.argv[1])
src = [os.path.join(job, f) for f in os.listdir(job) if f.startswith("원본")][0]
t0 = time.time()
used = []
log0 = cli.log


def log(m):
    if m.strip().startswith("모델:"):
        used.extend(x.strip() for x in m.split(":", 1)[1].split(","))
    log0(m)


style = ST.get(None)
ST.save_job(job, style)
info = cli.analyze(job, src)
info = cli.analyze_demos(job, info, [])
info = proofread.apply(job, info, True, log=log)
vis = P.backend_sees_images()
sh = sheets.make(src, job, info["words"]) if vis else []
plan, tl = P.make_plan(job, info, sh, cli.tl_factory(job, info), log=log, demo_sheets={}, style=style, longform=False)
plan["longform"] = False
json.dump(plan, open(os.path.join(job, "plan.json"), "w"), ensure_ascii=False, indent=1)
errs = P.validate(plan, info["words"], info["duration"], info.get("demos", []), False)
print(json.dumps({"ok": not errs, "errs": errs[:5], "sec": round(time.time() - t0, 1), "backend": P.BACKEND, "models": used,
                  "total": round(tl.total, 1), "topic": plan.get("topic")}, ensure_ascii=False), flush=True)
