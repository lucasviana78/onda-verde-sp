#!/usr/bin/env bash
# Baixa do OpenStreetMap (ODbL) a região central de SP, em duas consultas menores.
BBOX="-23.566,-46.660,-23.540,-46.630"
HOSTS="overpass.private.coffee overpass-api.de overpass.kumi.systems maps.mail.ru/osm/tools/overpass"
mkdir -p data

fetch() { # arquivo consulta
  for host in $HOSTS; do
    echo "tentando $host para $1"
    curl -sS -m 120 -A "onda-verde-poc" --data-urlencode "data=$2" "https://$host/api/interpreter" -o "$1.tmp" \
      && head -c 300 "$1.tmp" | grep -q '"version"' && python3 -c "import json,sys;json.load(open('$1.tmp'))" 2>/dev/null \
      && mv "$1.tmp" "$1" && ls -la "$1" && return 0
    head -c 300 "$1.tmp" 2>/dev/null | tr '\n' ' '; echo
  done
  return 1
}

[ -s data/osm_roads.json ] || fetch data/osm_roads.json "[out:json][timeout:100];(way[\"highway\"~\"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$\"]($BBOX);node[\"highway\"=\"traffic_signals\"]($BBOX););out tags geom;"
[ -s data/osm_buildings.json ] || fetch data/osm_buildings.json "[out:json][timeout:100];(way[\"building\"]($BBOX);way[\"leisure\"=\"park\"]($BBOX);way[\"landuse\"~\"^(grass|forest|cemetery)$\"]($BBOX););out tags geom;"
rm -f data/osm_raw.json

python3 - <<'EOF'
import json, collections, os
c = collections.Counter()
for f in ("data/osm_roads.json", "data/osm_buildings.json"):
    if not os.path.exists(f): print("faltando", f); continue
    for e in json.load(open(f))["elements"]:
        t = e.get("tags", {})
        if e["type"] == "node": c["signal"] += 1
        elif "highway" in t: c["road:" + t["highway"]] += 1
        elif "building" in t:
            c["building"] += 1; c["with_height"] += ("building:levels" in t or "height" in t)
        else: c["green"] += 1
print(dict(c))
EOF
