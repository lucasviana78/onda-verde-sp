#!/usr/bin/env python3
"""Converte o recorte do OpenStreetMap em data/map.json, a malha usada pela simulação."""
import json, math, re, sys, collections

S, W, N, E = -23.566, -46.660, -23.540, -46.630
LAT0, LON0 = (S + N) / 2, (W + E) / 2
KX = 111320 * math.cos(math.radians(LAT0))
KZ = 110540
MERGE = 18  # junta cruzamentos mais próximos que isso (pistas duplas viram um nó)

POLOS = [  # nome, lat, lon, peso de viagens
    ("Praça da Sé", -23.5503, -46.6339, 3),
    ("Anhangabaú", -23.5472, -46.6387, 3),
    ("República", -23.5436, -46.6425, 3),
    ("Terminal Bandeira", -23.5502, -46.6417, 2),
    ("Liberdade", -23.5578, -46.6345, 2),
    ("Paulista · MASP", -23.5614, -46.6558, 4),
    ("Paulista · Brigadeiro", -23.5645, -46.6520, 3),
    ("Consolação", -23.5508, -46.6520, 2),
]
ROAD = {  # classe: (pistas padrão por sentido, m/s, peso de phase)
    "motorway": (3, 17, 5), "trunk": (3, 17, 5), "primary": (2, 14, 4), "secondary": (2, 13, 3),
    "tertiary": (1, 11, 2), "unclassified": (1, 9, 1), "residential": (1, 8, 1),
}


def proj(lat, lon):
    return ((lon - LON0) * KX, (LAT0 - lat) * KZ)


def inside(lat, lon):
    return S <= lat <= N and W <= lon <= E


def key(p):
    return (round(p["lat"] * 1e7), round(p["lon"] * 1e7))


def length(pts):
    return sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


def simplify(pts, tol=1.2):
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    dx, dz = b[0] - a[0], b[1] - a[1]
    m = math.hypot(dx, dz) or 1
    best, bi = 0, 0
    for i in range(1, len(pts) - 1):
        d = abs((pts[i][0] - a[0]) * dz - (pts[i][1] - a[1]) * dx) / m
        if d > best:
            best, bi = d, i
    if best <= tol:
        return [a, b]
    return simplify(pts[: bi + 1], tol)[:-1] + simplify(pts[bi:], tol)


def trim(pts, r0, r1):
    total = length(pts)
    keep = max(4.0, total - r0 - r1)
    if total - r0 - r1 < 4:
        k = (total - 4) / max(1e-6, r0 + r1)
        r0, r1 = r0 * k, r1 * k
    out, walked = [], 0.0
    end = r0 + keep
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        seg = math.dist(a, b)
        if seg == 0:
            continue
        lo, hi = walked, walked + seg
        if hi >= r0 and lo <= end:
            t0, t1 = max(0, (r0 - lo) / seg), min(1, (end - lo) / seg)
            p0 = (a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0)
            p1 = (a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1)
            if not out:
                out.append(p0)
            out.append(p1)
        walked = hi
    return out


roads = json.load(open("data/osm_roads.json"))["elements"]
ways, signals = [], []
for e in roads:
    if e["type"] == "node":
        if inside(e["lat"], e["lon"]):
            signals.append(proj(e["lat"], e["lon"]))
        continue
    t = e.get("tags", {})
    cls = t.get("highway", "").replace("_link", "")
    if cls not in ROAD or t.get("access") in ("private", "no"):
        continue
    # Recorta no limite da área: o trecho que cruza a borda vira uma entrada ou saída.
    run = []
    for p in e["geometry"]:
        if inside(p["lat"], p["lon"]):
            run.append(p)
        else:
            if len(run) > 1:
                ways.append((run, t, cls))
            run = []
    if len(run) > 1:
        ways.append((run, t, cls))

use = collections.Counter()
ends = set()
for g, t, c in ways:
    for p in g:
        use[key(p)] += 1
    ends.add(key(g[0])); ends.add(key(g[-1]))
junction = {k for k, c in use.items() if c > 1} | ends
coord = {}
for g, t, c in ways:
    for p in g:
        coord[key(p)] = proj(p["lat"], p["lon"])

segs = []  # (ka, kb, pts, tags, cls)
for g, t, c in ways:
    cur = [g[0]]
    for p in g[1:]:
        cur.append(p)
        if key(p) in junction:
            segs.append((key(cur[0]), key(p), [coord[key(x)] for x in cur], t, c))
            cur = [p]

# União de cruzamentos muito próximos.
parent = {k: k for k in junction}
def find(k):
    while parent[k] != k:
        parent[k] = parent[parent[k]]
        k = parent[k]
    return k
for ka, kb, pts, t, c in segs:
    if length(pts) < MERGE and ka not in ends and kb not in ends:
        parent[find(ka)] = find(kb)
group = collections.defaultdict(list)
for k in junction:
    group[find(k)].append(coord[k])
center = {r: (sum(p[0] for p in v) / len(v), sum(p[1] for p in v) / len(v)) for r, v in group.items()}

# Links dirigidos.
raw = []
for ka, kb, pts, t, c in segs:
    a, b = find(ka), find(kb)
    if a == b:
        continue
    pts = [center[a]] + pts[1:-1] + [center[b]]
    one = t.get("oneway")
    if t.get("junction") == "roundabout" and one is None or t.get("highway") in ("motorway", "motorway_link"):
        one = "yes"
    default, v0, weight = ROAD[c]
    m = re.match(r"\d+", t.get("maxspeed", ""))
    if m:
        v0 = int(m.group()) / 3.6
    fwd = one != "-1"
    back = one not in ("yes", "1", "true") or one == "-1"
    try:
        total = int(t.get("lanes", 0))
    except ValueError:
        total = 0
    per = total if (fwd != back) else total // 2
    lanes = max(1, min(4, per or default))
    for d, a2, b2, p2 in ((fwd, a, b, pts), (back, b, a, pts[::-1])):
        if d:
            raw.append(dict(a=a2, b=b2, pts=p2, lanes=lanes, v0=round(v0, 1), w=weight, cls=c, name=t.get("name", ""), two=fwd and back))

# Só fica o que se conecta. Bordas são tratadas como ligadas entre si (a cidade continua lá fora).
border = {find(k) for k in ends if use[k] == 1 and min(
    coord[k][0] - proj(LAT0, W)[0], proj(LAT0, E)[0] - coord[k][0],
    coord[k][1] - proj(N, LON0)[1], proj(S, LON0)[1] - coord[k][1]) < 40}
adj, rev = collections.defaultdict(set), collections.defaultdict(set)
for l in raw:
    adj[l["a"]].add(l["b"]); rev[l["b"]].add(l["a"])
for x in border:
    adj["FORA"].add(x); adj[x].add("FORA"); rev["FORA"].add(x); rev[x].add("FORA")
def reach(start, g):
    seen, st = {start}, [start]
    while st:
        for y in g[st.pop()]:
            if y not in seen:
                seen.add(y); st.append(y)
    return seen
alive = (reach("FORA", adj) & reach("FORA", rev)) - {"FORA"}
raw = [l for l in raw if l["a"] in alive and l["b"] in alive]

idx = {}
for l in raw:
    for k in (l["a"], l["b"]):
        idx.setdefault(k, len(idx))
nodes = [None] * len(idx)
for k, i in idx.items():
    nodes[i] = dict(x=round(center[k][0], 1), z=round(center[k][1], 1), sig=0, gate=int(k in border), r=5)

# Raio de cada cruzamento, pela via mais larga que chega nele.
def half(l):
    return (l["lanes"] * 3.3 + 1.5) * (1 if l["two"] else 0.5)
for l in raw:
    for k in (l["a"], l["b"]):
        n = nodes[idx[k]]
        n["r"] = max(n["r"], half(l) + 1)

# Fases: agrupa quem chega ao cruzamento pelo ângulo da via.
incoming = collections.defaultdict(list)
for i, l in enumerate(raw):
    incoming[idx[l["b"]]].append(i)
def bearing_end(l):
    a, b = l["pts"][-2], l["pts"][-1]
    return math.atan2(b[1] - a[1], b[0] - a[0])
phase = [0] * len(raw)
weights = {}
for n, ls in incoming.items():
    # Eixo dominante pela média em ângulo dobrado, ponderada pela importância da via.
    sx = sum(raw[i]["w"] * raw[i]["lanes"] * math.cos(2 * bearing_end(raw[i])) for i in ls)
    sz = sum(raw[i]["w"] * raw[i]["lanes"] * math.sin(2 * bearing_end(raw[i])) for i in ls)
    ax = math.atan2(sz, sx) / 2
    w = [0, 0]
    for i in ls:
        off = abs(math.sin(bearing_end(raw[i]) - ax))
        phase[i] = 1 if off > 0.707 else 0
        w[phase[i]] += raw[i]["w"] * raw[i]["lanes"]
    weights[n] = w

# Semáforo do OSM vale para o cruzamento mais próximo, até 30 m.
used = 0
for sx, sz in signals:
    best, bd = None, 30
    for i, n in enumerate(nodes):
        d = math.hypot(n["x"] - sx, n["z"] - sz)
        if d < bd:
            best, bd = i, d
    if best is not None:
        used += 1
        nodes[best]["sig"] = 1
for i, n in enumerate(nodes):
    w = weights.get(i, [0, 0])
    if n["sig"] and (w[0] == 0 or w[1] == 0):
        n["sig"] = 0  # um só eixo chegando: nada para alternar
    n["w"] = w

links = []
for i, l in enumerate(raw):
    a, b = nodes[idx[l["a"]]], nodes[idx[l["b"]]]
    pts = simplify(l["pts"])
    pts = trim(pts, a["r"], b["r"])
    links.append(dict(a=idx[l["a"]], b=idx[l["b"]], ph=phase[i], lanes=l["lanes"], v0=l["v0"], cls=l["cls"],
                      two=int(l["two"]), name=l["name"], pts=[[round(p[0], 1), round(p[1], 1)] for p in pts]))

# Nomes para a tela: as vias principais mais extensas.
total = collections.Counter()
longest = {}
for l in links:
    if l["name"] and l["cls"] in ("trunk", "primary", "secondary"):
        L = length(l["pts"])
        total[l["name"]] += L
        if L > longest.get(l["name"], (0,))[0]:
            mid = l["pts"][len(l["pts"]) // 2]
            longest[l["name"]] = (L, mid)
labels = [dict(t=name, x=longest[name][1][0], z=longest[name][1][1]) for name, _ in total.most_common(12)]

polos = []
for name, lat, lon, w in POLOS:
    x, z = proj(lat, lon)
    near = [i for i, n in enumerate(nodes) if math.hypot(n["x"] - x, n["z"] - z) < 260 and not n["gate"]]
    if near:
        polos.append(dict(t=name, x=round(x, 1), z=round(z, 1), w=w, nodes=near))

# Prédios e áreas verdes.
buildings, greens = [], []
pal = json.load(open("data/osm_buildings.json"))["elements"]
def num(s):
    m = re.match(r"[\d.]+", str(s))
    return float(m.group()) if m else 0
def area(p):
    return abs(sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))) / 2
for e in pal:
    t, g = e.get("tags", {}), e.get("geometry")
    if not g or len(g) < 4 or not inside(g[0]["lat"], g[0]["lon"]):
        continue
    p = [proj(q["lat"], q["lon"]) for q in g[:-1]]
    if "building" in t:
        if area(p) < 30:
            continue
        h = num(t.get("height", 0)) or num(t.get("building:levels", 0)) * 3.2 or 9
        mid = len(p) // 2
        p = simplify(p[: mid + 1], 0.6)[:-1] + simplify(p[mid:] + [p[0]], 0.6)[:-1]
        if len(p) >= 3:
            buildings.append(dict(h=round(min(h, 170), 1), p=[v for q in p for v in (round(q[0], 1), round(q[1], 1))]))
    elif area(p) > 100:
        greens.append([v for q in p for v in (round(q[0], 1), round(q[1], 1))])

sig = sum(n["sig"] for n in nodes)
out = dict(bbox=[S, W, N, E], attribution="© OpenStreetMap contributors (ODbL)", nodes=nodes, links=links,
           polos=polos, labels=labels, buildings=buildings, greens=greens)
json.dump(out, open("data/map.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(dict(nodes=len(nodes), links=len(links), semaforos=sig, semaforos_osm=len(signals), mapeados=used,
           portoes=sum(n["gate"] for n in nodes), predios=len(buildings), verdes=len(greens),
           polos=[p["t"] for p in polos], vias=[l["t"] for l in labels]))
print("menor link", min(length(l["pts"]) for l in links), "tamanho", round(len(json.dumps(out)) / 1e6, 1), "MB")
