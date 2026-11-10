import argparse
import json
import math
import sqlite3
import statistics
from collections import Counter
from itertools import combinations
from pathlib import Path

DB_PATH = Path('/home/eric/Documents/workspace/state/tycp/data/dlt_history.sqlite3')

DEFAULT_FRONT_POOL = [8, 11, 12, 13, 18, 19, 20, 21, 22, 23, 24, 25, 28, 29, 30]
DEFAULT_BACK_POOL = [3, 8, 11, 12]

SUM_RANGE = (70, 120)
SUM_PREFERRED = (80, 110)
PREFERRED_AC = {4, 5, 6}
PREFERRED_FRONT_ODD_EVEN = {(3, 2), (2, 3)}
PREFERRED_BACK_ODD_EVEN = {(1, 1)}


def fmt(nums):
    return [f'{n:02d}' for n in nums]


def dlt_zones(nums):
    return [
        sum(1 for x in nums if 1 <= x <= 12),
        sum(1 for x in nums if 13 <= x <= 24),
        sum(1 for x in nums if 25 <= x <= 35),
    ]


def load_history_from_db(db_path=None):
    target_db = Path(db_path) if db_path else DB_PATH
    if not target_db.exists():
        fallback = Path(__file__).resolve().parents[2] / "data" / "traeclaw.sqlite3"
        if fallback.exists():
            target_db = fallback
    if not target_db.exists():
        return []
    try:
        conn = sqlite3.connect(target_db)
        rows = conn.execute('''
            SELECT draw_num, draw_time, front_1, front_2, front_3, front_4, front_5, back_1, back_2
            FROM dlt_results ORDER BY draw_num ASC
        ''').fetchall()
        conn.close()
        history = []
        for r in rows:
            front = sorted([int(r[2]), int(r[3]), int(r[4]), int(r[5]), int(r[6])])
            back = sorted([int(r[7]), int(r[8])])
            history.append({
                'draw_num': r[0],
                'draw_time': r[1],
                'front': front,
                'back': back,
                'front_sum': sum(front),
                'back_sum': sum(back),
            })
        return history
    except Exception:
        return []


def compute_adaptive_dlt_weights(history):
    n_win = len(history)
    if n_win < 15:
        return {
            'w_consec': 1.0, 'w_repeat': 1.0, 'w_hot': 1.0, 'w_hazard': 1.0,
            'w_zone': [1.0, 1.0, 1.0], 'w_back_odd': 1.0, 'w_back_even': 1.0,
            'label': '[v9.0默认基准配比] 连号1.0x 重号1.0x 热号1.0x 危险率1.0x 三区(1.0,1.0,1.0)',
            'metrics': {}
        }
    w15 = history[-15:]
    consec_cnt = 0
    rep_sum = 0
    for idx in range(1, len(w15)):
        cur = set(w15[idx]['front'])
        prev = set(w15[idx - 1]['front'])
        rep_sum += len(cur & prev)
        fs = w15[idx]['front']
        if any(fs[i + 1] - fs[i] == 1 for i in range(len(fs) - 1)):
            consec_cnt += 1
    p_consec = consec_cnt / (len(w15) - 1)
    mu_rep = rep_sum / (len(w15) - 1)
    w_consec = max(0.85, min(1.25, 1.0 + 0.80 * (p_consec - 0.493)))
    w_repeat = max(0.80, min(1.25, 1.0 + 0.40 * (mu_rep - 0.727)))

    z1 = sum(1 for d in w15 for x in d['front'] if 1 <= x <= 12)
    z2 = sum(1 for d in w15 for x in d['front'] if 13 <= x <= 24)
    z3 = sum(1 for d in w15 for x in d['front'] if 25 <= x <= 35)
    w_z1 = max(0.90, min(1.15, 1.0 + 0.015 * (25.7 - z1)))
    w_z2 = max(0.90, min(1.15, 1.0 + 0.015 * (25.7 - z2)))
    w_z3 = max(0.90, min(1.15, 1.0 + 0.015 * (23.6 - z3)))

    hot_cnt = 0
    warm_cnt = 0
    total_front = 0
    for i in range(max(0, n_win - 10), n_win):
        cur_f = history[i]['front']
        prevs = history[:i]
        for n in cur_f:
            gap = 0
            for pd in reversed(prevs):
                if n in pd['front']: break
                gap += 1
            if gap <= 2: hot_cnt += 1
            elif 3 <= gap <= 6: warm_cnt += 1
            total_front += 1
    r_hot = hot_cnt / total_front if total_front > 0 else 0.36
    r_warm = warm_cnt / total_front if total_front > 0 else 0.42
    w_hot = max(0.85, min(1.25, 1.0 + 0.80 * (r_hot - 0.36)))
    w_hazard = max(0.85, min(1.25, 1.0 + 0.80 * (r_warm - 0.42)))

    w12 = history[-12:]
    back_odd = sum(1 for d in w12 for b in d['back'] if b % 2 == 1)
    total_back = sum(len(d['back']) for d in w12)
    r_odd = back_odd / total_back if total_back > 0 else 0.5
    w_back_odd = 1.15 if r_odd < 0.45 else (0.90 if r_odd > 0.55 else 1.0)
    w_back_even = 1.15 if r_odd > 0.55 else (0.90 if r_odd < 0.45 else 1.0)

    label = f"[v9.0数据自适应动态调参] 连号权重 {w_consec:.2f}x, 重号容忍 {w_repeat:.2f}x, 热号动量 {w_hot:.2f}x, 遗漏危险率 {w_hazard:.2f}x, 三区偏离补偿({w_z1:.2f}, {w_z2:.2f}, {w_z3:.2f})"
    return {
        'w_consec': w_consec, 'w_repeat': w_repeat, 'w_hot': w_hot, 'w_hazard': w_hazard,
        'w_zone': [w_z1, w_z2, w_z3],
        'w_back_odd': w_back_odd, 'w_back_even': w_back_even,
        'label': label,
        'metrics': {'p_consec': p_consec, 'mu_rep': mu_rep, 'r_hot': r_hot, 'r_warm': r_warm}
    }


def compute_dynamic_pools_v6(history):
    if len(history) < 30:
        return DEFAULT_FRONT_POOL, DEFAULT_BACK_POOL, None
    window = history[-200:] if len(history) >= 200 else history
    n_win = len(window)
    last1_f = set(window[-1]['front'])
    last2_f = set(window[-2]['front']) if n_win >= 2 else set()
    last1_b = set(window[-1]['back'])

    adapt = compute_adaptive_dlt_weights(history)

    f6, f15, f35, f90 = Counter(), Counter(), Counter(), Counter()
    exp_f = {i: 0.0 for i in range(1, 36)}
    for idx, d in enumerate(reversed(window)):
        w = math.exp(-0.045 * idx)
        for r in d['front']:
            exp_f[r] += w
            if idx < 6: f6[r] += 1
            if idx < 15: f15[r] += 1
            if idx < 35: f35[r] += 1
            if idx < 90: f90[r] += 1

    om_f = {i: 0 for i in range(1, 36)}
    for i in range(1, 36):
        gap = 0
        for d in reversed(window):
            if i in d['front']:
                break
            gap += 1
        om_f[i] = gap

    trans1 = {i: 0.0 for i in range(1, 36)}
    trans2 = {i: 0.0 for i in range(1, 36)}
    co_f = Counter()
    consec_co = Counter()
    for idx in range(len(window) - 1):
        cur_f = set(window[idx]['front'])
        nxt_f = window[idx + 1]['front']
        ov1 = len(cur_f & last1_f)
        if ov1 > 0:
            rw = 0.5 + 0.5 * (idx / len(window))
            for nf in nxt_f:
                trans1[nf] += ov1 * rw
        if idx < len(window) - 2:
            ov2 = len(cur_f & last2_f)
            if ov2 > 0:
                for nf in window[idx + 2]['front']:
                    trans2[nf] += ov2 * 0.5
    for d in window[-80:]:
        for a, b in combinations(d['front'], 2):
            co_f[(a, b)] += 1
            if b - a == 1:
                consec_co[(a, b)] += 1

    cp_om = {}
    for a in range(1, 35):
        g = 0
        for d in reversed(window):
            fs = set(d['front'])
            if a in fs and (a + 1) in fs:
                break
            g += 1
        cp_om[(a, a + 1)] = g

    knn_f = {i: 0.0 for i in range(1, 36)}
    knn_b = {i: 0.0 for i in range(1, 13)}
    if len(window) >= 30:
        sims = []
        for idx in range(1, len(window) - 1):
            ov1 = len(set(window[idx]['front']) & last1_f)
            ov2 = len(set(window[idx - 1]['front']) & last2_f)
            b_ov = len(set(window[idx]['back']) & last1_b)
            sim = ov1 * 2.2 + ov2 * 1.1 + b_ov * 1.2
            if sim >= 2.2:
                sims.append((sim, window[idx + 1]))
        sims.sort(key=lambda x: x[0], reverse=True)
        for sim, nxt_d in sims[:24]:
            for r in nxt_d['front']:
                knn_f[r] += sim * 0.35
            for b in nxt_d['back']:
                knn_b[b] += sim * 0.45

    max_t1 = max(trans1.values()) or 1.0
    max_t2 = max(trans2.values()) or 1.0
    max_exp = max(exp_f.values()) or 1.0
    max_knn = max(knn_f.values()) or 1.0
    tail_freq = Counter(r % 10 for d in window[-10:] for r in d['front'])

    front_scores = {}
    for n in range(1, 36):
        s = (exp_f[n] / max_exp) * 3.2 * adapt['w_hot'] + (f15[n] / 15.0) * 2.4 * adapt['w_hot'] + (f35[n] / 35.0) * 2.0 + (f90[n] / 90.0) * 1.2
        s += (trans1[n] / max_t1) * 2.5 + (trans2[n] / max_t2) * 1.0 + (knn_f[n] / max_knn) * 1.8
        om = om_f[n]
        if 2 <= om <= 6: s += 1.25 * adapt['w_hazard']
        elif om in (7, 8): s += 0.85 * adapt['w_hazard']
        elif om in (9, 10, 13, 15): s += 0.95 * adapt['w_hazard']
        elif om in (11, 12, 14): s += 0.45 * adapt['w_hazard']
        elif 16 <= om <= 20: s += 0.85 * adapt['w_hazard']
        elif om >= 21: s += 0.35 * adapt['w_hazard']
        elif om == 1: s += 0.55 * adapt['w_hazard']
        elif om == 0: s += (0.45 if f6[n] <= 2 else -0.45) * adapt['w_repeat']
        if (n - 1 in last1_f) or (n + 1 in last1_f): s += 0.75
        if ((n - 1 in last1_f and n - 2 in last2_f) or (n + 1 in last1_f and n + 2 in last2_f)): s += 0.65
        if tail_freq[n % 10] >= 3: s += 0.25
        if 12 <= n <= 29: s += 0.35
        best_adj = 0.0
        if n > 1: best_adj = max(best_adj, consec_co[(n - 1, n)] * 0.12 * adapt['w_consec'])
        if n < 35: best_adj = max(best_adj, consec_co[(n, n + 1)] * 0.12 * adapt['w_consec'])
        z_idx = 0 if n <= 12 else (1 if n <= 24 else 2)
        s *= adapt['w_zone'][z_idx]
        front_scores[n] = s + best_adj

    z1 = sorted(range(1, 13), key=lambda x: -front_scores[x])
    z2 = sorted(range(13, 25), key=lambda x: -front_scores[x])
    z3 = sorted(range(25, 36), key=lambda x: -front_scores[x])
    seed_pool = set(z1[:4] + z2[:4] + z3[:4])
    for n in sorted(range(1, 36), key=lambda x: -front_scores[x]):
        if len(seed_pool) >= 15:
            break
        seed_pool.add(n)
    candidate_pool = sorted(seed_pool, key=lambda x: -front_scores[x])

    top13 = candidate_pool[:13]
    best_f8 = None
    best_f8_sc = -1e9
    for f8_c in combinations(top13, 8):
        z_cnt = [sum(1 for x in f8_c if 1 <= x <= 12), sum(1 for x in f8_c if 13 <= x <= 24), sum(1 for x in f8_c if 25 <= x <= 35)]
        if min(z_cnt) < 1 or max(z_cnt) > 4:
            continue
        odd_cnt = sum(1 for x in f8_c if x % 2 == 1)
        if odd_cnt < 2 or odd_cnt > 6:
            continue
        f_sum = sum(f8_c)
        if f_sum < 95 or f_sum > 195:
            continue
        sc = sum(front_scores[x] for x in f8_c)
        for a, b in combinations(f8_c, 2):
            sc += co_f[(min(a, b), max(a, b))] * 0.08
        s_f8 = sorted(f8_c)
        consec_pairs = [(a, b) for a, b in zip(s_f8, s_f8[1:]) if b - a == 1]
        consec_bonus = 0.0
        if 1 <= len(consec_pairs) <= 2:
            consec_bonus = sum(consec_co[cp] * 0.15 * adapt['w_consec'] for cp in consec_pairs)
            for a, b in consec_pairs:
                gcp = cp_om.get((a, b), 999)
                if gcp <= 9 or (25 <= gcp <= 34):
                    consec_bonus += 0.25
                if ((a - 1) in last1_f) and ((b + 1) in last1_f):
                    consec_bonus -= 0.35
            sc += (0.90 + consec_bonus) * adapt['w_consec']
        tails = Counter(x % 10 for x in f8_c)
        same_tails = sum(1 for v in tails.values() if v >= 2)
        if 1 <= same_tails <= 3:
            sc += 0.60
        rep = len(set(f8_c) & last1_f)
        if 1 <= rep <= 2:
            sc += 0.70 * adapt['w_repeat']
        elif rep >= 4:
            sc -= 1.2 * (2.0 - adapt['w_repeat'])
        roads = [sum(1 for x in f8_c if x % 3 == r) for r in range(3)]
        if min(roads) >= 2:
            sc += 0.50
        if sc > best_f8_sc:
            best_f8_sc = sc
            best_f8 = sorted(f8_c)

    if not best_f8:
        best_f8 = sorted(candidate_pool[:8])
    rem = [x for x in sorted(range(1, 36), key=lambda x: -front_scores[x]) if x not in best_f8]

    def rank_exp_f(curr_set, rem_list):
        best_n, best_sc = None, -1e9
        z_cnt = [sum(1 for x in curr_set if 1 <= x <= 12), sum(1 for x in curr_set if 13 <= x <= 24), sum(1 for x in curr_set if 25 <= x <= 35)]
        min_z = z_cnt.index(min(z_cnt))
        for n in rem_list[:10]:
            sc = front_scores[n]
            for c in curr_set:
                pair = (min(n, c), max(n, c))
                sc += co_f[pair] * 0.06
                if abs(n - c) == 1:
                    other_side = n - (c - n)
                    if other_side not in curr_set:
                        sc += (0.45 + consec_co[pair] * 0.12) * adapt['w_consec']
            n_z = 0 if n <= 12 else (1 if n <= 24 else 2)
            if n_z == min_z:
                sc += 0.45
            if sc > best_sc:
                best_sc = sc
                best_n = n
        return best_n

    f8 = list(best_f8)
    n9 = rank_exp_f(f8, rem); f9 = sorted(f8 + [n9]); rem.remove(n9)
    n10 = rank_exp_f(f9, rem); f10 = sorted(f9 + [n10]); rem.remove(n10)
    n11 = rank_exp_f(f10, rem); f11 = sorted(f10 + [n11]); rem.remove(n11)

    om_b = {b: 0 for b in range(1, 13)}
    for b in range(1, 13):
        gap = 0
        for d in reversed(window):
            if b in d['back']:
                break
            gap += 1
        om_b[b] = gap
    bf10 = Counter(b for d in window[-10:] for b in d['back'])
    bf25 = Counter(b for d in window[-25:] for b in d['back'])
    bf60 = Counter(b for d in window[-60:] for b in d['back'])
    b_trans, b_pair = Counter(), Counter()
    for idx in range(len(window) - 1):
        cb = set(window[idx]['back'])
        nb = window[idx + 1]['back']
        ov = len(cb & last1_b)
        if ov > 0:
            for x in nb:
                b_trans[x] += ov
    for d in window[-80:]:
        b_pair[tuple(sorted(d['back']))] += 1

    back_scores = {}
    for b in range(1, 13):
        om = om_b[b]
        bs = 0.0
        if 3 <= om <= 7: bs += 1.65
        elif 8 <= om <= 13: bs += 1.45
        elif 1 <= om <= 2: bs += 0.95
        elif om == 0: bs += 0.40 if bf10[b] <= 2 else -0.50
        else: bs += 1.00
        if om in (2, 4, 5, 7, 10, 11): bs += 0.25
        elif om == 1: bs -= 0.20
        bs += bf10[b] * 0.45 + bf25[b] * 0.45 + bf60[b] * 0.25
        bs += b_trans[b] * 0.35 + knn_b[b] * 0.25
        if (b - 1 in last1_b) or (b + 1 in last1_b):
            bs += 0.45
        if b % 2 == 1:
            bs *= adapt['w_back_odd']
        else:
            bs *= adapt['w_back_even']
        back_scores[b] = bs

    f11_set = set(f11)
    allowed_back = [b for b in range(1, 13) if b not in f11_set]
    best_back_pair, best_bp_sc = None, -1e9
    for b1, b2 in combinations(allowed_back, 2):
        sc = back_scores[b1] + back_scores[b2] + b_pair[(b1, b2)] * 0.25
        if (b1 % 2) != (b2 % 2): sc += 0.65
        if (b1 <= 6 and b2 >= 7): sc += 0.55
        if 2 <= (b2 - b1) <= 8: sc += 0.35
        if sc > best_bp_sc:
            best_bp_sc = sc
            best_back_pair = [b1, b2]

    best_5 = sorted(sorted(f8, key=lambda x: -front_scores[x])[:5])
    front_pool_15 = list(f11) + rem[:4]
    ranked_backs = sorted(allowed_back, key=lambda b: -back_scores[b])
    rem_b = [b for b in ranked_backs if b not in best_back_pair]
    back_pool_4 = best_back_pair + rem_b[:2]

    assert len(set(f8)) == 8 and len(set(f10)) == 10 and len(set(f11)) == 11, "DLT front pools contain duplicates"
    assert len(set(front_pool_15)) == 15, "DLT front_pool_15 contains duplicates"
    assert set(f11).isdisjoint(set(best_back_pair)), "DLT front/back overlap detected"

    v6_bundles = {
        'base_front': fmt(best_5),
        'base_back': fmt(sorted(best_back_pair)),
        'front_8': fmt(f8),
        'front_10': fmt(f10),
        'front_11': fmt(f11),
        'ranked_fronts': fmt(front_pool_15),
        'ranked_backs': fmt(back_pool_4),
        'strategy_model': 'dlt-v9.0-adaptive',
        'version': 'v9.0',
        'adaptive_weights': adapt
    }
    return front_pool_15, back_pool_4, v6_bundles


def odd_even_counts(nums):
    odd = sum(n % 2 for n in nums)
    even = len(nums) - odd
    return odd, even


def has_consecutive_pair(nums):
    nums = sorted(nums)
    return any(b - a == 1 for a, b in zip(nums, nums[1:]))


def ac_value(nums):
    nums = sorted(nums)
    diffs = {nums[j] - nums[i] for i in range(len(nums)) for j in range(i + 1, len(nums))}
    return len(diffs) - (len(nums) - 1)


def front_score(nums):
    total = sum(nums)
    odd_even = odd_even_counts(nums)
    ac = ac_value(nums)
    consecutive = has_consecutive_pair(nums)

    if not (SUM_RANGE[0] <= total <= SUM_RANGE[1]):
        return None
    if odd_even not in PREFERRED_FRONT_ODD_EVEN:
        return None
    if not consecutive:
        return None
    if ac not in PREFERRED_AC:
        return None

    score = 0
    if SUM_PREFERRED[0] <= total <= SUM_PREFERRED[1]:
        score += 3
    score += 2 if ac in PREFERRED_AC else 0
    score += 1 if consecutive else 0

    mid_hits = sum(12 <= n <= 29 for n in nums)
    score += mid_hits

    return {
        'front': nums,
        'sum': total,
        'odd_even': odd_even,
        'ac': ac,
        'score': score,
    }


def back_score(nums):
    odd_even = odd_even_counts(nums)
    if odd_even not in PREFERRED_BACK_ODD_EVEN:
        return None
    return {
        'back': nums,
        'odd_even': odd_even,
        'score': 1,
    }


def recommend(front_pool, back_pool, limit):
    front_candidates = []
    for combo in combinations(sorted(set(front_pool)), 5):
        scored = front_score(list(combo))
        if scored:
            front_candidates.append(scored)

    back_candidates = []
    for combo in combinations(sorted(set(back_pool)), 2):
        scored = back_score(list(combo))
        if scored:
            back_candidates.append(scored)

    front_candidates.sort(key=lambda x: (-x['score'], abs(95 - x['sum']), x['front']))
    back_candidates.sort(key=lambda x: (x['back']))

    results = []
    used_patterns = set()
    for front in front_candidates:
        for back in back_candidates:
            pattern = tuple(n in front['front'] for n in [12, 19, 22, 24, 29])
            key = (tuple(front['front']), tuple(back['back']))
            if key in used_patterns:
                continue
            used_patterns.add(key)
            results.append({
                'front': fmt(front['front']),
                'back': fmt(back['back']),
                'front_sum': front['sum'],
                'front_odd_even': list(front['odd_even']),
                'back_odd_even': list(back['odd_even']),
                'front_ac': front['ac'],
                'has_consecutive_pair': True,
                'score': front['score'] + back['score'],
                'core_pattern': pattern,
            })
            if len(results) >= limit:
                return results
    return results


def parse_pool(text, default):
    if not text:
        return default
    return [int(x) for x in str(text).replace(',', ' ').split() if x.strip()]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--front-pool', default='')
    parser.add_argument('--back-pool', default='')
    parser.add_argument('--limit', type=int, default=10)
    args = parser.parse_args()

    dyn_front, dyn_back, v6_bundles = compute_dynamic_pools_v6(load_history_from_db())
    front_pool = parse_pool(args.front_pool, dyn_front)
    back_pool = parse_pool(args.back_pool, dyn_back)

    result = {
        'db_path': str(DB_PATH),
        'strategy_model': 'dlt-v6.0-markov-knn' if v6_bundles else 'dlt-legacy',
        'rules': {
            'front_sum_range': list(SUM_RANGE),
            'front_sum_preferred': list(SUM_PREFERRED),
            'front_odd_even': [list(x) for x in sorted(PREFERRED_FRONT_ODD_EVEN)],
            'back_odd_even': [list(x) for x in sorted(PREFERRED_BACK_ODD_EVEN)],
            'require_consecutive_pair': True,
            'front_ac_preferred': sorted(PREFERRED_AC),
        },
        'front_pool': fmt(sorted(set(front_pool))),
        'back_pool': fmt(sorted(set(back_pool))),
        'v6_bundles': v6_bundles,
        'recommendations': recommend(front_pool, back_pool, args.limit),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
