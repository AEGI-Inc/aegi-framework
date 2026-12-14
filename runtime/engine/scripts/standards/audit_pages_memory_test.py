"""감사 로그 쪽 수가 많아도 판정기 메모리가 쪽 수에 비례해 늘지 않는지 확인한다.
실테넌트 감사 로그는 수천 쪽(Slack SL-11 은 2시간에 5,354쪽, 약 7.9GB)이 된다. 모든 쪽을 목록으로 쥐면 Python 이 메모리 부족으로 죽는다.
여기서는 Atlassian(CF-90, JI-90)을 본다. Slack(slack_help)은 #200 이 감사 로그만 든 원본 처리와 함께 고친다(aegi-framework #192)."""
import contextlib
import io
import json
import os
import runpy
import sys
import tempfile
import tracemalloc
import unittest


HERE = os.path.dirname(os.path.abspath(__file__))
ENTRIES_PER_PAGE = 300


def write(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(value, f)


def page(params, payload):
    return {"request_params": params, "payload": payload}


def audit_entry(i):
    return {"id": f"e{i}", "date_create": 1765000000 + i, "action": "user_login",
            "actor": {"type": "user", "user": {"id": f"U{i % 97}", "email": f"u{i % 97}@example.invalid"}},
            "entity": {"type": "user", "user": {"id": f"U{i % 89}", "name": "x" * 40}}, "context": {"ua": "y" * 60}}


def atlassian_raw(raw, pages):
    write(os.path.join(raw, "atlassian", "JI-02-0001.json"), page({}, [{"accountId": "a1"}]))
    for n in range(pages):
        records = [audit_entry(n * ENTRIES_PER_PAGE + i) for i in range(ENTRIES_PER_PAGE)]
        write(os.path.join(raw, "atlassian", f"JI-90-{n + 1:04d}.json"), page({}, {"records": records}))
        write(os.path.join(raw, "atlassian", f"CF-90-{n + 1:04d}.json"), page({}, {"results": records}))


def run_detector(slug, build_raw, pages):
    """판정기를 이 프로세스에서 돌려 결과와 tracemalloc 최고 사용량을 돌려준다"""
    with tempfile.TemporaryDirectory() as work:
        raw = os.path.join(work, "raw", "run")
        dataset = os.path.join(work, "dataset")
        out = os.path.join(work, "out")
        build_raw(raw, pages)
        write(os.path.join(dataset, "objects.json"), [])
        os.makedirs(out)
        saved = {k: os.environ.get(k) for k in ("AEGI_STD_RAW", "AEGI_STD_DATASET", "AEGI_STD_OUT")}
        os.environ.update(AEGI_STD_RAW=raw, AEGI_STD_DATASET=dataset, AEGI_STD_OUT=out)
        sys.modules.pop("std_paths", None)
        sys.path.insert(0, HERE)
        tracemalloc.start()
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                runpy.run_path(os.path.join(HERE, slug + ".py"), run_name="__main__")
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
            sys.path.remove(HERE)
            sys.modules.pop("std_paths", None)
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        with open(os.path.join(out, slug + ".json"), encoding="utf-8") as f:
            return json.load(f), peak


class AuditPagesMemoryTest(unittest.TestCase):
    def assert_flat(self, slug, build_raw, note_has):
        one, peak_one = run_detector(slug, build_raw, 1)
        many_pages = 40
        many, peak_many = run_detector(slug, build_raw, many_pages)
        notes = " ".join(i["note"] for i in many["items"])
        self.assertIn(note_has(many_pages * ENTRIES_PER_PAGE), notes)
        # 한 쪽을 파싱한 객체는 수백 KB 다. 쪽을 모두 쥐면 40쪽에서 수십 MB 가 늘어난다
        self.assertLess(peak_many - peak_one, 8 * 1024 * 1024, f"{slug}: 1쪽 {peak_one}B, {many_pages}쪽 {peak_many}B")

    def test_atlassian_support_does_not_hold_every_audit_page(self):
        self.assert_flat("atlassian_support", atlassian_raw, lambda n: f"Confluence {n}건, Jira {n}건")


if __name__ == "__main__":
    unittest.main()
