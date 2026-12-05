"""The loader's plan (T-557): run with `python3 -I tools/texts/test_load_text.py`. Writing to a vault, and writing
nothing the second time, is tested end to end against a real core in e2e/texts.spec.ts."""
import json, os, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import load_text as L  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
FIX = os.path.join(ROOT, "e2e", "fixtures", "texts")


class Plan(unittest.TestCase):
    def test_types_are_well_formed(self):
        self.assertIn("practice-text", L.TYPES)
        for name, (desc, fields) in L.TYPES.items():
            self.assertIsInstance(desc, str, name)
            self.assertTrue(fields, name)
            for fname, fdef in fields.items():
                self.assertIn("type", fdef, f"{name}.{fname}")

    def test_a_compound_holds_every_lemma_in_it(self):
        p = L.plan(L.read_input(os.path.join(FIX, "food-prayer.json")), FIX)
        words = {w["form"]: w["lemmas"] for v in p["fields"]["verses"] for l in v["lines"] for w in l["words"]}
        self.assertEqual(words["brahmārpaṇam"], ["arpaṇa", "brahman"])  # brahma stands alone as brahman
        self.assertEqual(words["brahma-karma-samādhinā"], ["samādhi", "karman", "brahman"])  # karman from its `also`
        self.assertEqual(words["haviḥ"], ["havis"])
        self.assertEqual(p["path"], "Texts/Food prayer")
        self.assertEqual(sorted(p["files"]), ["verse 1", "verse 2"])
        self.assertIn("*brahmārpaṇaṁ brahma havir brahmāgnau brahmaṇā hutam*", p["body"])

    def test_a_hebrew_text_is_right_to_left(self):
        p = L.plan(L.read_input(os.path.join(FIX, "shema.json")), FIX)
        self.assertEqual((p["fields"]["script"], p["fields"]["dir"]), ("hebr", "rtl"))
        self.assertEqual(sorted(p["files"]), ["text"])

    def test_what_the_loader_wrote_leaves_out_librarys_fields(self):
        f = {"verses": [], "language": "sa"}
        self.assertEqual(L.written(f, "x"), L.written({**f, "sit_verse": "1", "loaded": "old"}, "x"))
        self.assertNotEqual(L.written(f, "x"), L.written({**f, "tradition": "edited"}, "x"))

    def test_whole_number_times_hash_as_the_hub_gives_them_back(self):
        p = L.plan(L.read_input(os.path.join(FIX, "shema.json")), FIX)
        f = p["fields"]
        self.assertEqual(f["verses"][0]["lines"][0]["start"], 0)  # the fixture's first line starts at 0
        back = json.loads(json.dumps(f).replace("0.3", "0.30"))  # what a JavaScript hub returns: 0, not 0.0
        self.assertEqual(L.written(back, p["body"]), L.written(f, p["body"]))
        self.assertEqual(L.written({**f, "verses": json.loads(json.dumps(f["verses"]).replace('"start": 0,', '"start": 0.0,'))}, p["body"]), L.written(f, p["body"]))

    def test_a_field_the_json_dropped_is_cleared_not_kept(self):
        f = {"language": "sa", "verses": [], "tradition": "old"}
        self.assertEqual(L.written({**f, "tradition": None}, "x"), L.written({"language": "sa", "verses": []}, "x"))
        self.assertIn("tradition", L.owned())
        self.assertNotIn("sit_verse", L.owned())
        self.assertEqual(L.storage_paths({"verses": [{"recording": {"path": "/api/storage/2026/a.mp3"}}], "recording": "/api/storage/b.mp3"}), ["2026/a.mp3", "b.mp3"])

    def test_a_broken_text_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            src = os.path.join(d, "t.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump({"title": "T", "recording": {"file": "missing.mp3"}, "verses": [{"lines": [
                    {"text": "a b", "start": 3, "end": 1, "words": [{"form": "a"}]}]}]}, f)
            with self.assertRaises(SystemExit) as e: L.plan(L.read_input(src), d)
            for said in ("no file at", "ends before it starts", "without form or gloss"): self.assertIn(said, str(e.exception))


if __name__ == "__main__":
    unittest.main()
