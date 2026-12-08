import io
import json
import unittest

from checks import read_request


def gws_admin(key):
    return {"fixture_key": key, "canonical": {"provider": "gws", "object_type": "User", "properties": {"isAdmin": True}}}


def okta_user(key):
    return {"fixture_key": key, "canonical": {"provider": "okta", "object_type": "User", "properties": {}}}


class StreamTests(unittest.TestCase):
    def test_line_input_keeps_only_wanted_objects(self):
        objects = [gws_admin("a"), okta_user("u1"), okta_user("u2"), gws_admin("b")]
        text = '{"check":"admin_auth","policy":{},"objects":[\n' + "".join((("," if i else "") + json.dumps(o) + "\n") for i, o in enumerate(objects)) + "]}"
        check, kept, policy = read_request(io.StringIO(text))
        self.assertEqual((check, policy), ("admin_auth", {}))
        self.assertEqual([o["fixture_key"] for o in kept], ["a", "b"])
        # 줄바꿈이 있어도 JSON 으로 읽힌다(예전 방식 검사기와 호환)
        self.assertEqual(len(json.loads(text)["objects"]), 4)

    def test_single_line_input_is_read_whole(self):
        text = json.dumps({"check": "admin_auth", "policy": {}, "objects": [okta_user("u1")]})
        self.assertEqual(len(read_request(io.StringIO(text))[1]), 1)

    def test_empty_objects(self):
        self.assertEqual(read_request(io.StringIO('{"check":"admin_auth","policy":null,"objects":[\n]}'))[1], [])


if __name__ == "__main__":
    unittest.main()
