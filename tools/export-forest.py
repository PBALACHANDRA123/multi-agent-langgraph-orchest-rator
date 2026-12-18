import json, math
import numpy as np
from sklearn.ensemble import IsolationForest

def samples(n, seed, abnormal=False):
    r = np.random.default_rng(seed)
    return r.normal([55,60,3] if not abnormal else [95,100,25], [5,6,1], (n,3))

m = IsolationForest(random_state=42, contamination=.03).fit(samples(1000,1))
EULER = 0.5772156649015329
def avg_path(n):
    if n <= 1: return 0.0
    return 2.0*(math.log(n-1)+EULER) - 2.0*(n-1)/n

def node(est, i, depth=0):
    t = est.tree_
    if t.children_left[i] == -1:
        # sklearn adds the number of edges on the path plus the average path length
        # for the leaf's sample count (see _compute_chunked_score_samples).
        return depth + avg_path(int(t.n_node_samples[i]))
    return [int(t.feature[i]), float(t.threshold[i]), node(est, t.children_left[i], depth+1), node(est, t.children_right[i], depth+1)]

trees = [node(e, 0) for e in m.estimators_]
scale = avg_path(int(m.max_samples_))
out = {"trees": trees, "scale": scale, "offset": float(m.offset_)}
json.dump(out, open('/tmp/forest.json','w'), separators=(',',':'))
print('trees', len(trees), 'scale', round(scale,6), 'offset', m.offset_, 'bytes', len(open('/tmp/forest.json').read()))
print('sklearn predict', m.predict([[55,60,3],[95,99,900]]).tolist())
print('decision', m.decision_function([[55,60,3],[95,99,900]]).round(4).tolist())
