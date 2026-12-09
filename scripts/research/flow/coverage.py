"""Audit the required stored history without fetching or modifying broker data."""
import argparse
import datetime as dt
import json
import sqlite3

parser = argparse.ArgumentParser()
parser.add_argument("--db", required=True)
parser.add_argument("--end", required=True, help="Last exclusive date, YYYY-MM-DD")
args = parser.parse_args()
end = dt.date.fromisoformat(args.end)
start = end - dt.timedelta(days=365)
epoch = lambda day: int(dt.datetime.combine(day, dt.time(), dt.timezone.utc).timestamp() * 1000)
db = sqlite3.connect("file:" + args.db + "?mode=ro", uri=True)
rows = db.execute(
    "select symbol,count(*),min(t),max(t),count(distinct date((t/1000)+19800,'unixepoch')) "
    "from candles where tf='5m' and t>=? and t<? group by symbol order by symbol",
    (epoch(start), epoch(end)),
).fetchall()
report = {
    "engineVersion": 1,
    "window": {"from": str(start), "toExclusive": str(end)},
    "verdict": "inconclusive",
    "summary": "Coverage audit only. Hypotheses require point-in-time membership, event coverage and execution simulation.",
    "symbols": [
        {"symbol": s, "bars": n, "first": first, "last": last, "sessions": sessions}
        for s, n, first, last, sessions in rows
    ],
    "count": len(rows),
    "bars": sum(row[1] for row in rows),
}
print(json.dumps(report, indent=2))
