"""AICE Pro 수행평가(초급) 도우미 — 각 세트 폴더에 `수행평가.py` 로 복사된다.

노트북에서 쓰는 함수
  log_experiment(cfg, scores, note, seconds)   실험 한 번을 실험기록.csv 에 한 줄 추가
  show_log()                                    실험 기록 표
  plot_log()                                    실험별 검증 점수 막대 + 기준선(단순 예측·기준 노트북·목표)
  ablation(run_fn, cfg)                         컬럼을 하나씩 뺐을 때 점수 변화 표(기록에는 남기지 않음)
  check_step(name, ok, ok_msg, fail_msg)        체크포인트 메시지
  check_experiments()                           바꿔 보기 과제 완료 여부(실험 기록에서 자동 확인)
  check_answers(answers)                        '왜 그럴까?' 객관식 확인
  beat_baseline()                               기준 점수를 넘었는지
  save_submission(model, test, pred, report, answers, phone)   제출 파일 저장
  grade(phone)                                  루브릭 자동 채점(서술 내용은 교사·LLM 이 따로 봄)
"""
import base64
import hashlib
import json
import os
import re
import time
import zlib

import numpy as np
import pandas as pd

TASK = json.load(open("과제.json", encoding="utf-8"))
LOG = "실험기록.csv"
LOWER = TASK["metric"] in ("mae", "rmse")


def _cfg_json(cfg):
    return json.dumps({k: (list(v) if isinstance(v, (list, tuple)) else v) for k, v in cfg.items()}, ensure_ascii=False, sort_keys=True)


# ───────────────────────── 실험 기록 ─────────────────────────
def log_experiment(cfg, scores, note="", seconds=None):
    row = {"no": 1, "time": time.strftime("%H:%M:%S"), "note": note, "label": cfg.get("LABEL", TASK["label"]), "config": _cfg_json(cfg),
           **{k: round(float(v), 4) for k, v in scores.items()}, "seconds": round(seconds or 0, 1)}
    if os.path.exists(LOG):
        old = pd.read_csv(LOG)
        row["no"] = int(old["no"].max()) + 1 if len(old) else 1
        df = pd.concat([old, pd.DataFrame([row])], ignore_index=True)
    else:
        df = pd.DataFrame([row])
    df.to_csv(LOG, index=False)
    tag = "" if row["label"] == TASK["label"] else f" [정답 컬럼: {row['label']}]"
    print(f"[실험 {row['no']}] {note or '(메모 없음)'}{tag} → 검증 " +
          " · ".join(f"{k} = {row[k]:.4f}" for k in scores) + f"  ({row['seconds']}초)")
    return row["no"]


def load_log():
    return pd.read_csv(LOG) if os.path.exists(LOG) else pd.DataFrame()


def show_log(n=30):
    df = load_log()
    if df.empty:
        print("아직 실험 기록이 없습니다.")
        return df
    cols = ["no", "note"] + (["label"] if "label" in df else []) + [TASK["metric"]] +         [c for c in df.columns if c not in ("no", "note", "label", "time", "config", "seconds", TASK["metric"])] + ["seconds"]
    return df[cols].tail(n)


def clear_log():
    if os.path.exists(LOG):
        os.remove(LOG)
    print("실험 기록을 지웠습니다.")


def plot_log():
    """실험별 검증 점수 막대그래프(브라우저에 한글 글꼴이 없을 수 있어 그래프 글자는 영어·번호로, 설명은 표로)."""
    import warnings
    import matplotlib.pyplot as plt
    df = load_log()
    if df.empty:
        print("아직 실험 기록이 없습니다.")
        return
    m = TASK["metric"]
    df = df[df[m].notna()] if m in df else df.iloc[0:0]        # 원래 정답 컬럼으로 한 실험만(정답 컬럼을 바꾼 실험은 지표가 달라 따로 봄)
    if df.empty:
        print("원래 정답 컬럼으로 한 실험이 없습니다.")
        return
    ref = TASK["ref"]
    fig, ax = plt.subplots(figsize=(max(6, 0.6 * len(df) + 2), 3.6))
    ax.bar([str(n) for n in df["no"]], df[m], color="#4C78A8")
    lines = (("naive_val", "naive", "#999999"), ("baseline_val", "baseline", "#F58518"), ("target_val", "target", "#54A24B"))
    for key, name, color in lines:
        v = ref.get(key)
        if v is not None and abs(v) < 1e8:
            ax.axhline(v, ls="--", color=color, lw=1.2, label=f"{name} {v:g}")
    ax.set_xlabel("experiment no.")
    ax.set_ylabel(f"validation {m}" + (" (lower is better)" if LOWER else " (higher is better)"))
    ax.legend(fontsize=8, loc="best")
    plt.tight_layout()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        plt.show()
    print("점선: 회색 단순 예측 · 주황 기준 노트북 · 초록 목표.  번호별 메모:",
          " / ".join(f"{r.no}. {r.note}" for r in df.itertuples()))


def ablation(run_fn, cfg):
    """FEATURES 를 하나씩 뺐을 때 검증 점수 변화(기록에는 남기지 않음)."""
    m = TASK["metric"]
    base = run_fn(cfg, log=False)[1][m]
    rows = []
    for f in cfg["FEATURES"]:
        c = dict(cfg, FEATURES=[x for x in cfg["FEATURES"] if x != f])
        s = run_fn(c, log=False)[1][m]
        rows.append({"뺀 컬럼": f, m: round(s, 4), "변화": round(s - base, 4)})
    out = pd.DataFrame(rows).sort_values("변화", ascending=not LOWER).reset_index(drop=True)
    print(f"모든 컬럼 사용 시 {m} = {base:.4f}. '변화'가 {'클수록' if LOWER else '작을수록(음수)'} 중요한 컬럼입니다.")
    return out


# ───────────────────────── 체크 ─────────────────────────
def check_step(name, ok, ok_msg="맞습니다", fail_msg="다시 확인하세요"):
    print(("✅ " if ok else "❌ ") + f"[{name}] " + (ok_msg if ok else fail_msg))
    return bool(ok)


def _match(cfg, rule):
    v = cfg.get(rule["key"])
    if "eq_or_missing" in rule:
        return v is None or v == rule["eq_or_missing"]
    if "eq" in rule:
        return v == rule["eq"]
    if "contains" in rule:
        return isinstance(v, list) and rule["contains"] in v
    if "not_contains" in rule:
        return isinstance(v, list) and rule["not_contains"] not in v
    if "len_le" in rule:
        return isinstance(v, list) and len(v) <= rule["len_le"]
    if "len_ge" in rule:
        return isinstance(v, list) and len(v) >= rule["len_ge"]
    return False


def _comparable(df):
    """최종 제출과 같은 조건의 실험만(예: 이미지는 최종 4종 실험만) 남긴다."""
    rules = list(TASK.get("best_rules") or []) + [{"key": "LABEL", "eq_or_missing": TASK["label"]}]   # 원래 정답 컬럼 실험만
    if df.empty:
        return df
    keep = [all(_match(json.loads(c), r) for r in rules) for c in df["config"]]
    return df[keep]


def best_config():
    """실험 기록에서 검증 점수가 가장 좋은 설정을 돌려준다(최종 제출과 같은 조건의 실험 중)."""
    df = _comparable(load_log())
    m = TASK["metric"]
    r = df.loc[df[m].idxmin() if LOWER else df[m].idxmax()]
    print(f"가장 좋은 실험: {int(r['no'])}. {r['note']} → 검증 {m} = {r[m]:.4f}")
    return json.loads(r["config"])


def experiment_status():
    df = load_log()
    cfgs = [json.loads(c) for c in df["config"]] if not df.empty else []
    out = []
    for ex in TASK["experiments"]:
        hits = [i for i, c in enumerate(cfgs) if all(_match(c, r) for r in ex["rules"])]
        out.append((ex["name"], bool(hits), [int(df.iloc[i]["no"]) for i in hits]))
    return out


def check_experiments():
    st = experiment_status()
    for name, ok, nos in st:
        print(("✅ " if ok else "⬜ ") + name + (f"  (실험 {', '.join(map(str, nos[:3]))})" if ok else ""))
    print(f"→ {sum(o for _, o, _ in st)} / {len(st)} 완료")
    return st


def _h(s):
    return hashlib.sha1((TASK["set"] + "|" + str(s).strip().lower()).encode("utf-8")).hexdigest()[:10]


def check_answers(answers):
    ok = 0
    for i, q in enumerate(TASK["questions"], 1):
        a = answers.get(f"Q{i}")
        good = a is not None and _h(a) == q["answer_hash"]
        ok += good
        print(("✅ " if good else "❌ ") + f"Q{i}: {a}" + ("" if good else "  — 실험 결과를 다시 보고 생각해 보세요"))
    return ok


def beat_baseline():
    df = _comparable(load_log())
    if df.empty:
        print("실험 기록이 없습니다.")
        return False
    m = TASK["metric"]
    best = df[m].min() if LOWER else df[m].max()
    b = TASK["ref"]["baseline_val"]
    ok = best < b if LOWER else best > b
    print(f"가장 좋은 검증 {m} = {best:.4f} (기준 노트북 {b:g}) → " + ("✅ 기준 점수를 넘었습니다" if ok else "아직 넘지 못했습니다"))
    return ok


# ───────────────────────── 제출·채점 ─────────────────────────
def save_submission(model, test, pred, report, answers, phone="01012345678"):
    import joblib
    no = TASK["problem_no"]
    if hasattr(model, "save"):
        model.save(f"{phone}_{no}.h5")
    else:
        joblib.dump(model, f"{phone}_{no}.pkl")
    sub = test.copy()
    sub[TASK["label"]] = list(pred)
    sub.to_csv(f"{phone}_{no}.csv", index=False)
    open("서술.txt", "w", encoding="utf-8").write(report.strip() + "\n")
    json.dump(answers, open("답안.json", "w", encoding="utf-8"), ensure_ascii=False)
    print("저장:", f"{phone}_{no}.csv", sub.shape, "· 서술.txt · 답안.json · 실험기록.csv")


def _key():
    raw = base64.b64decode(TASK["key"])
    return json.loads(zlib.decompress(bytes(b ^ 0x5A for b in raw)).decode("utf-8"))


def _metric(m, y, p):
    if m in ("mae", "rmse"):
        d = np.asarray(p, float) - np.asarray(y, float)
        return float(np.mean(np.abs(d))) if m == "mae" else float(np.sqrt(np.mean(d ** 2)))
    y, p = np.asarray(y).astype(str), np.asarray(p).astype(str)
    if m == "accuracy":
        return float((y == p).mean())
    tp = np.sum((p == "1") & (y == "1")); fp = np.sum((p == "1") & (y != "1")); fn = np.sum((p != "1") & (y == "1"))
    return 0.0 if tp == 0 else float(2 * tp / (2 * tp + fp + fn))


def grade(phone="01012345678"):
    """루브릭 자동 채점: 실행·재현 15 · 실험 수행 30 · 성능 30 · 해석·설명 25 (서술 내용 점수는 잠정 — 교사·LLM 확인)."""
    no, lab, m = TASK["problem_no"], TASK["label"], TASK["metric"]
    rows = []
    # 1) 실행·재현 15
    files = [f"{phone}_{no}.csv", "서술.txt", "답안.json", LOG]
    has_model = any(f.startswith(f"{phone}_{no}.") and not f.endswith(".csv") for f in os.listdir("."))
    s1 = 5 if all(os.path.exists(f) for f in files) and has_model else 0
    fmt_ok, val = False, None
    if os.path.exists(f"{phone}_{no}.csv"):
        sub, test = pd.read_csv(f"{phone}_{no}.csv"), pd.read_csv(TASK["test_file"])
        kc = TASK["key_col"]
        fmt_ok = list(sub.columns) == list(test.columns) + [lab] and len(sub) == len(test) and \
            (not kc or (sub[kc].astype(str).values == test[kc].astype(str).values).all())
        if lab in sub.columns and len(sub) == len(test):
            val = _metric(m, _key()["y"], sub[lab].fillna(0 if LOWER else "").values)
    s1 += 5 if fmt_ok else 0
    df = load_log()
    repro = False
    if not df.empty:
        g = df.groupby("config")[m].agg(["count", "min", "max"])
        repro = bool(((g["count"] >= 2) & ((g["max"] - g["min"]).abs() < 1e-3)).any())
    s1 += 5 if repro else 0
    rows.append(("실행·재현", 15, s1, f"제출 파일 {'OK' if s1 >= 5 else '부족'} · 형식 {'OK' if fmt_ok else '오류'} · 같은 설정 두 번 실행 시 같은 점수 {'OK' if repro else '미확인'}"))
    # 2) 실험 수행 30
    st = experiment_status()
    done = sum(o for _, o, _ in st)
    s2 = round(30 * done / len(st))
    rows.append(("실험 수행", 30, s2, f"바꿔 보기 과제 {done}/{len(st)}"))
    # 3) 성능 30
    s3, note = 0, "예측 CSV 없음"
    if val is not None:
        frac = 0
        for th, f in TASK["tiers"]:
            if (val <= th) if LOWER else (val >= th):
                frac = f
                break
        s3 = round(30 * frac)
        note = f"테스트 {m} = {val:.4f} (구간 " + " / ".join(f"{th:g}→{int(f * 30)}점" for th, f in TASK["tiers"]) + ")"
    rows.append(("성능", 30, s3, note))
    # 4) 해석·설명 25 (객관식 10 + 서술 형식 15, 서술 내용은 잠정)
    ans = json.load(open("답안.json", encoding="utf-8")) if os.path.exists("답안.json") else {}
    qok = sum(_h(ans.get(f"Q{i}")) == q["answer_hash"] for i, q in enumerate(TASK["questions"], 1) if ans.get(f"Q{i}") is not None)
    s4 = round(10 * qok / max(1, len(TASK["questions"])))
    rep = open("서술.txt", encoding="utf-8").read() if os.path.exists("서술.txt") else ""
    sents = [x for x in re.split(r"[.!?。]\s*|\n", rep) if len(x.strip()) >= 8]
    nums = re.findall(r"\d+\.?\d*", rep)
    words = [w for w in TASK["report_keywords"] if w.lower() in rep.lower()]
    s4 += (7 if len(sents) >= 3 else 3 if sents else 0) + (4 if len(nums) >= 2 else 0) + (4 if len(words) >= 2 else 2 if words else 0)
    rows.append(("해석·설명", 25, s4, f"객관식 {qok}/{len(TASK['questions'])} · 서술 {len(sents)}문장·숫자 {len(nums)}개·핵심어 {words[:4]} (내용은 교사 확인)"))
    total = sum(r[2] for r in rows)
    print(f"{'영역':<8}{'배점':>4}{'점수':>6}  근거")
    for name, pts, sc, why in rows:
        print(f"{name:<8}{pts:>4}{sc:>6}  {why}")
    print(f"총점(자동): {total} / 100")
    return total
