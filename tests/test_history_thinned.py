"""A long history gets thinner with age, and keeps its beginning.

    .venv/bin/python -m unittest discover -s tests -p 'test_history_thinned.py'
"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
import vfs as store

DAY = 86400.0


class ThinnedTest(unittest.TestCase):
    def test_the_first_and_the_last_hour_stay_and_it_thins_with_age(self):
        # an hour of writing on each of 60 days, one version each half minute
        times = [day * DAY + n * 30 for day in range(60) for n in range(120)]
        now = times[-1]
        gone = set(store.thinned(times, 1440, now))
        kept = [t for i, t in enumerate(times) if i not in gone]
        self.assertEqual(len(kept), 1440)
        self.assertEqual((kept[0], kept[-120:]), (times[0], times[-120:]))
        per_day = [sum(day * DAY <= t < (day + 1) * DAY for t in kept) for day in range(60)]
        self.assertGreater(min(per_day), 0)      # every day is still there
        self.assertGreater(sum(per_day[50:59]), 2 * sum(per_day[1:10]))      # the recent ones in more detail

    def test_it_is_the_same_one_at_a_time_as_a_day_goes_by(self):
        times, t = [0.0], 0.0
        for n in range(4000):
            t += 30 if n % 200 else DAY
            times.append(t)
            for i in store.thinned(times, 300, t):
                times.pop(i)
        self.assertEqual((len(times), times[0]), (300, 0.0))
        gaps = [b - a for a, b in zip(times, times[1:])]
        self.assertLess(max(gaps), 4 * DAY)      # never a hole of more than a few of its days


class StoreTest(unittest.TestCase):
    def test_a_document_past_its_limit(self):
        with tempfile.TemporaryDirectory() as root, mock.patch.object(store, "RETENTION_VERSIONS", 20), mock.patch.object(store, "KEEP_NEWEST", 5), \
                mock.patch.object(store.time, "time") as clock:
            kept = store.VFS(Path(root))
            for n in range(60):
                clock.return_value = 1e9 + n * 60
                kept.save("a.md", f"draft {n}")
            rows = [r["hash"] for r in kept.db.execute("SELECT hash FROM versions ORDER BY at")]
            texts = [kept.blobs.get(h).decode() for h in rows]
            self.assertEqual((len(texts), texts[0], texts[-5:]), (20, "draft 0", [f"draft {n}" for n in range(55, 60)]))
            self.assertEqual({p.name for p in Path(root).glob("blobs/*/*")}, set(rows))      # what was dropped left no text behind
            kept.close()


if __name__ == "__main__":
    unittest.main()
