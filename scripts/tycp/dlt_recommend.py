import argparse
import json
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


def compute_dynamic_pools_v6(history):
    if len(history) < 30:
        return DEFAULT_FRONT_POOL, DEFAULT_BACK_POOL, None
    recent120 = history[-120:]
    recent60 = history[-60:]
    recent30 = history[-30:]
    recent10 = history[-10:]
    last1 = history[-1]
    last2 = history[-2] if len(history) >= 2 else last1
    last1_f = set(last1['front'])
    last2_f = set(last2['front'])

    f10, f30, f60, f120 = Counter(), Counter(), Counter(), Counter()
    for d in recent10: f10.update(d['front'])
    for d in recent30: f30.update(d['front'])
    for d in recent60: f60.update(d['front'])
    for d in recent120: f120.update(d['front'])

    omission = {}
    for n in range(1, 36):
        gap = 0
        for d in reversed(recent120):
            if n in d['front']:
                break
            gap += 1
        omission[n] = gap

    trans_counts = Counter()
    trans_base = Counter()
    pair_counts = Counter()
    for i in range(len(recent120) - 1):
        cur = recent120[i]['front']
        nxt = recent120[i + 1]['front']
        for a in cur:
            trans_base[a] += 1
            for b in nxt:
                trans_counts[(a, b)] += 1
        for p in combinations(sorted(cur), 2):
            pair_counts[p] += 1

    knn_scores = []
    lookback = history[-250:-1] if len(history) > 250 else history[:-1]
    for i in range(len(lookback) - 1):
        d = lookback[i]
        overlap = len(set(d['front']) & last1_f)
        z_a = dlt_zones(d['front'])
        z_b = dlt_zones(last1['front'])
        sim = overlap * 2.5 - abs(d['front_sum'] - last1['front_sum']) * 0.03 - sum(abs(z_a[k] - z_b[k]) * 0.4 for k in range(3))
        knn_scores.append((sim, lookback[i + 1]))
    knn_scores.sort(reverse=True, key=lambda x: x[0])
    knn_next = Counter()
    for sim, nxt_d in knn_scores[:25]:
        for r in nxt_d['front']:
            knn_next[r] += max(sim, 0.5)

    front_scores = {}
    for n in range(1, 36):
        sc = 0.0
        sc += (f10[n] / 10.0) * 3.0 + (f30[n] / 30.0) * 4.5 + (f60[n] / 60.0) * 3.2 + (f120[n] / 120.0) * 2.0
        om = omission[n]
        if 3 <= om <= 8:
            sc += 0.65
        elif 1 <= om <= 2:
            sc += 0.25
        elif om == 0:
            sc += 0.12 if f30[n] >= 5 else -0.22
        elif 9 <= om <= 14:
            sc += 0.20
        else:
            sc -= 0.30
        if ((n - 1) in last1_f) or ((n + 1) in last1_f):
            sc += 0.40
        if n in last2_f and n not in last1_f:
            sc += 0.28
        tr_prob = sum(trans_counts[(a, n)] / max(trans_base[a], 1) for a in last1['front'])
        sc += tr_prob * 1.60
        sc += knn_next[n] * 0.08
        if 12 <= n <= 24:
            sc += 0.22
        front_scores[n] = sc

    ranked_fronts = [n for n, _ in sorted(front_scores.items(), key=lambda kv: (-kv[1], kv[0]))]
    top13 = ranked_fronts[:13]
    target_sum = statistics.median([d['front_sum'] for d in recent30])

    best_5 = None
    best_5_sc = -1e9
    for combo in combinations(top13, 5):
        z = dlt_zones(combo)
        if min(z) < 1 or max(z) > 3:
            continue
        odd = sum(1 for x in combo if x % 2 == 1)
        if odd not in (2, 3):
            continue
        consec = sum(1 for a, b in zip(combo, combo[1:]) if b - a == 1)
        if consec > 2:
            continue
        sc = sum(front_scores[x] for x in combo)
        pair_syn = sum(pair_counts[tuple(sorted(p))] for p in combinations(combo, 2))
        sc += pair_syn * 0.04
        sc -= abs(sum(combo) - target_sum) * 0.025
        if sc > best_5_sc:
            best_5_sc = sc
            best_5 = sorted(combo)

    if best_5 is None:
        best_5 = sorted(ranked_fronts[:5])

    rem = [n for n in ranked_fronts if n not in best_5]
    front_pool_15 = best_5 + rem[:10]

    # Back balls (1..12, pick 2)
    b10, b30, b60, b120 = Counter(), Counter(), Counter(), Counter()
    for d in recent10: b10.update(d['back'])
    for d in recent30: b30.update(d['back'])
    for d in recent60: b60.update(d['back'])
    for d in recent120: b120.update(d['back'])

    b_om = {}
    for b in range(1, 13):
        gap = 0
        for d in reversed(recent120):
            if b in d['back']:
                break
            gap += 1
        b_om[b] = gap

    b_pair = Counter()
    b_trans = Counter()
    b_base = Counter()
    for i in range(len(recent120) - 1):
        cur_b = recent120[i]['back']
        nxt_b = recent120[i + 1]['back']
        b_pair[tuple(sorted(cur_b))] += 1
        for a in cur_b:
            b_base[a] += 1
            for b in nxt_b:
                b_trans[(a, b)] += 1

    last_b_set = set(last1['back'])
    back_scores = {}
    for b in range(1, 13):
        sc = (b10[b] / 10.0) * 1.8 + (b30[b] / 30.0) * 3.2 + (b60[b] / 60.0) * 2.5 + (b120[b] / 120.0) * 1.8
        om = b_om[b]
        if 3 <= om <= 8:
            sc += 0.65
        elif 1 <= om <= 2:
            sc += 0.25
        elif om >= 9:
            sc += 0.35
        elif om == 0:
            sc -= 0.35
        if b10[b] >= 4:
            sc -= 0.50
        tr_p = sum(b_trans[(a, b)] / max(b_base[a], 1) for a in last1['back'])
        sc += tr_p * 1.2
        if ((b - 1) in last_b_set) or ((b + 1) in last_b_set):
            sc += 0.22
        back_scores[b] = sc

    ranked_backs = [b for b, _ in sorted(back_scores.items(), key=lambda kv: (-kv[1], kv[0]))]
    best_back_pair = None
    best_bp_sc = -1e9
    for pair in combinations(ranked_backs[:6], 2):
        odd = sum(1 for x in pair if x % 2 == 1)
        sc = back_scores[pair[0]] + back_scores[pair[1]]
        if odd == 1:
            sc += 0.35
        if (pair[0] <= 6 and pair[1] >= 7) or (pair[1] <= 6 and pair[0] >= 7):
            sc += 0.25
        sc += b_pair[tuple(sorted(pair))] * 0.05
        if sc > best_bp_sc:
            best_bp_sc = sc
            best_back_pair = sorted(pair)
    if best_back_pair is None:
        best_back_pair = sorted(ranked_backs[:2])

    rem_b = [b for b in ranked_backs if b not in best_back_pair]
    back_pool_4 = best_back_pair + rem_b[:2]

    v6_bundles = {
        'base_front': fmt(best_5),
        'base_back': fmt(best_back_pair),
        'front_8': fmt(sorted(best_5 + rem[:3])),
        'front_10': fmt(sorted(best_5 + rem[:5])),
        'front_11': fmt(sorted(best_5 + rem[:6])),
        'ranked_fronts': fmt(front_pool_15),
        'ranked_backs': fmt(back_pool_4),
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
