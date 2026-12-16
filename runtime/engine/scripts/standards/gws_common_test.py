"""gws_common.load_drive_files_and_perms 시험.
GW-07 원본에서 잘린 inline permissions 보다 완전한 inline permissions 를 우선하고,
별도 permissions.list 쪽이 있으면 우선 적용하는지 본다.
사용: python -m unittest runtime/engine/scripts/standards/gws_common_test.py
"""
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import gws_common


def write_page(gw_dir, name, payload, params=None):
    with open(os.path.join(gw_dir, name), "w", encoding="utf-8") as fh:
        json.dump({
            "provider": "gws",
            "call_id": "GW-07",
            "request_params": params or {},
            "payload": payload,
        }, fh)


class LoadDriveFilesAndPermsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.gw = os.path.join(self.tmp.name, "gws")
        os.makedirs(self.gw)

    def tearDown(self):
        self.tmp.cleanup()

    def test_prefers_complete_inline_over_earlier_truncated_inline(self):
        truncated = [{"id": "p1", "type": "user", "role": "owner", "emailAddress": "alice@example.test"}]
        complete = [
            {"id": "p1", "type": "user", "role": "owner", "emailAddress": "alice@example.test"},
            {"id": "p2", "type": "user", "role": "reader", "emailAddress": "bob@example.test"},
            {"id": "p3", "type": "anyone", "role": "reader"},
        ]
        # 비소유자 쪽(잘린 inline)이 소유자 쪽(완전한 inline)보다 먼저 읽히는 경우
        write_page(self.gw, "GW-07-0001.json", {
            "files": [{
                "id": "f1",
                "name": "Doc",
                "permissionIds": ["p1", "p2", "p3"],
                "permissions": truncated,
            }],
        }, {"user": "bob@example.test"})
        write_page(self.gw, "GW-07-0002.json", {
            "files": [{
                "id": "f1",
                "name": "Doc",
                "permissionIds": ["p1", "p2", "p3"],
                "permissions": complete,
            }],
        }, {"user": "alice@example.test"})

        files, perms = gws_common.load_drive_files_and_perms(self.gw)
        self.assertIn("f1", files)
        self.assertEqual([p["id"] for p in perms["f1"]], ["p1", "p2", "p3"])

    def test_keeps_complete_inline_when_truncated_comes_later(self):
        complete = [
            {"id": "p1", "type": "user", "role": "owner"},
            {"id": "p2", "type": "anyone", "role": "reader"},
        ]
        truncated = [{"id": "p1", "type": "user", "role": "owner"}]
        write_page(self.gw, "GW-07-0001.json", {
            "files": [{"id": "f1", "permissions": complete}],
        }, {"user": "alice@example.test"})
        write_page(self.gw, "GW-07-0002.json", {
            "files": [{"id": "f1", "permissionIds": ["p1", "p2", "p3"], "permissions": truncated}],
        }, {"user": "bob@example.test"})

        _, perms = gws_common.load_drive_files_and_perms(self.gw)
        self.assertEqual([p["id"] for p in perms["f1"]], ["p1", "p2"])

    def test_picks_longest_when_all_inline_lists_are_truncated(self):
        write_page(self.gw, "GW-07-0001.json", {
            "files": [{
                "id": "f1",
                "permissionIds": ["p1", "p2", "p3"],
                "permissions": [{"id": "p1"}],
            }],
        }, {"user": "u1@example.test"})
        write_page(self.gw, "GW-07-0002.json", {
            "files": [{
                "id": "f1",
                "permissionIds": ["p1", "p2", "p3"],
                "permissions": [{"id": "p1"}, {"id": "p2"}],
            }],
        }, {"user": "u2@example.test"})

        _, perms = gws_common.load_drive_files_and_perms(self.gw)
        self.assertEqual([p["id"] for p in perms["f1"]], ["p1", "p2"])

    def test_separate_permissions_list_overrides_inline_regardless_of_order(self):
        write_page(self.gw, "GW-07-0001.json", {
            "files": [{
                "id": "f1",
                "permissionIds": ["p1", "p2"],
                "permissions": [{"id": "p1"}],
            }],
        }, {"user": "alice@example.test"})
        write_page(self.gw, "GW-07-0002.json", {
            "permissions": [{"id": "p1"}, {"id": "p2"}, {"id": "p3"}],
        }, {"user": "alice@example.test", "file": "f1"})
        # 별도 permissions.list 이후에 다른 사용자의 inline 이 와도 덮어쓰지 않아야 한다
        write_page(self.gw, "GW-07-0003.json", {
            "files": [{
                "id": "f1",
                "permissions": [{"id": "p1"}],
            }],
        }, {"user": "bob@example.test"})

        _, perms = gws_common.load_drive_files_and_perms(self.gw)
        self.assertEqual([p["id"] for p in perms["f1"]], ["p1", "p2", "p3"])


if __name__ == "__main__":
    unittest.main()
