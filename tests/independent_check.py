"""Standard-library audit. Read fixtures and a previously captured candidate digest only."""
import csv
import hashlib
import json
import struct
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / "assets" / "fixtures"
START = datetime(2026, 12, 20, tzinfo=timezone.utc)
SERVICES = {"api-gateway": "production", "billing": "production", "notification": "staging"}
checks = 0


def check(condition, label):
    global checks
    checks += 1
    if not condition:
        raise ValueError(label)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def iso(i):
    return (START + timedelta(minutes=i * 15)).strftime("%Y-%m-%dT%H:%M:%SZ")


def p95(values):
    return sorted(values)[(95 * len(values) - 1) // 100] if values else None


def summary(rows):
    n = sum(r["request_count"] for r in rows)
    e = sum(r["error_count"] for r in rows)
    samples = [x for r in rows for x in r["latencies_ms"]]
    return [n, e, 100 * e / n if n else None, p95(samples), bool(rows), n > 0]


def display(rows):
    vals = summary(rows)
    if not rows:
        vals[:2] = [None, None]
    if vals[2] is not None:
        vals[2] = struct.pack(">d", vals[2]).hex()
    return vals


def compare_csv(name, records):
    with (INPUT / (name + ".csv")).open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        columns = list(records[0])
        if name == "telemetry":
            columns[-1] = "latencies_ms_json"
        check(reader.fieldnames == columns, "CSV columns")
        parsed = list(reader)
    check(len(parsed) == len(records), name + " count")
    for idx, (item, raw) in enumerate(zip(parsed, records)):
        if name == "telemetry":
            for k in ("request_count", "error_count"):
                item[k] = int(item[k])
            item["latencies_ms"] = json.loads(item.pop("latencies_ms_json"))
        check(item == raw, (name, idx))


data = read(INPUT / "telemetry.json")
events = read(INPUT / "events.json")
cases = read(INPUT / "cases.json")
expected = read(ROOT / "tests" / "expected_results.json")
rows = data["rows"]
check([data["schema_version"], data["seed"], data["bucket_minutes"], data["dataset_start"],
       data["dataset_end"]] == [1, 1092101917, 15, iso(0), iso(96)], "metadata")
check(len(rows) == 288, "coverage")
compare_csv("telemetry", rows)
compare_csv("events", events)
times = [iso(i) for i in range(97)]
buckets = {s: [] for s in SERVICES}
for j, row in enumerate(rows):
    i, pos = divmod(j, 3)
    s = list(SERVICES)[pos]
    check(row["service_id"] == s and row["environment"] == SERVICES[s], "service")
    check([row["bucket_start"], row["bucket_end"]] == times[i:i+2], "UTC")
    n, e, samples = row["request_count"], row["error_count"], row["latencies_ms"]
    check(type(n) is int and type(e) is int and 0 <= e <= n == len(samples), "counts")
    check(all(type(v) is int and 1 <= v <= 5000 for v in samples), "latency")
    buckets[s].append(row)
check(len({e["event_id"] for e in events}) == len(events), "event ids")
for e in events:
    check(e["timestamp"] in times[1:] and SERVICES[e["service_id"]] == e["environment"], "event")


def small(name):
    return cases["datasets"][name]["telemetry"]["rows"]


for name in ("single", "weighted"):
    check(summary(small(name))[:3] == [200, 4, 2], name)
for name, (_, target) in zip(("five", "numeric", "single", "empty", "repeat", "twenty",
                              "twentyOne", "merged"), expected["p95"]):
    check(p95(cases["samples"][name]) == target, name)
for name in ("zero", "empty"):
    check(summary(small(name)) == [0, 0, None, None, name == "zero", False], name)
edge = cases["datasets"]["boundary"]["events"]
check([e["timestamp"][11:16] for e in edge if times[16] < e["timestamp"] <= times[20]]
      == expected["boundary"]["includedEvents"], "event boundary")
print("N1-N4", summary(small("weighted")), p95(cases["samples"]["five"]), "CSV", len(rows), len(events))


def history(records):
    state, last = "unknown", None
    snapshots = [(state, last, True)]
    changes = []
    for r in records:
        n, e, _, latency, _, _ = summary([r])
        if n:
            last = r["bucket_end"]
            new = "healthy"
            if e * 100 >= n * 5 or latency >= 700:
                new = "critical"
            elif e * 100 >= n * 2 or latency >= 450:
                new = "warning"
            if new != state and (state, new) != ("unknown", "healthy"):
                action = "trigger"
                if new == "healthy":
                    action = "recover"
                elif state == "critical":
                    action = "downgrade"
                elif state == "warning":
                    action = "escalate"
                changes.append((last, action))
            state = new
        snapshots.append((state, last, not n))
    return snapshots, changes


states = {}
timeline = [(e["timestamp"], e["event_id"], e["service_id"]) for e in events]
for s, series in buckets.items():
    states[s], changes = history(series)
    check([t[11:16] + " " + a for t, a in changes] == expected["defaultTransitions"][s], s)
    print(s, changes)
    timeline.extend((t, "|".join((s, t, a)), s) for t, a in changes)
check(states["notification"][70] == ("critical", times[69], True), "stale")
carry, triggers = history(small("windowCarry"))
check(carry[-1][0] == "critical" and triggers == [(times[32], "trigger")], "carry")
check(not any(times[32] < t <= times[36] for t, _ in triggers), "open left")
check([a for _, a in history(small("initialCritical"))[1]] == ["trigger", "recover"], "direct")
for k, target in expected["activeAll"].items():
    idx = times.index("2026-12-20T" + k + ":00Z")
    check(sum(states[s][idx][0] in ("warning", "critical") for s in SERVICES) == target, k)
timeline.sort(key=lambda x: (-times.index(x[0]), x[1]))
day = summary(rows)
print("N5-N6 day", day)
check(day[:2] == [28514, 187] and day[3] == 293, "day regression")

# Match the JS candidate only after independent calculation. No JS module is executed.
digest = hashlib.sha256()
windows = 0
for i in range(97):
    for env in ("all", "production", "staging"):
        for service in ("all", *SERVICES):
            ids = [s for s in SERVICES if env in ("all", SERVICES[s]) and service in ("all", s)]
            latest = [[s, *states[s][i]] for s in ids]
            active = sum(status in ("warning", "critical") for _, status, _, _ in latest)
            for hours in (1, 6, 12, 24):
                left = max(0, i - 4 * hours)
                groups = [[buckets[s][j] for s in ids] for j in range(left, i)] if ids else []
                subset = [r for group in groups for r in group]
                cards = display(subset)
                points = [display(group) for group in groups]
                check(len(subset) == (i-left)*len(ids), "bucket selection")
                check(sum(p[0] for p in points) == (cards[0] or 0), "requests")
                check(sum(p[1] for p in points) == (cards[1] or 0), "errors")
                visible = [eid for t, eid, s in timeline if s in ids and times[left] < t <= times[i]]
                record = [i, env, service, hours, cards, active, latest, visible, points]
                digest.update((json.dumps(record, separators=(",", ":")) + "\n").encode())
                windows += 1
result = {"windows": windows, "sha256": digest.hexdigest()}
print("independent result", result)
check(windows == 4656, "windows")
check(result == read(ROOT / "evidence" / "view-digest.json"), "candidate mismatch")
print("PASS", checks, "checks")
