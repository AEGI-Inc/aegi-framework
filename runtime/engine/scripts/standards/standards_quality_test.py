"""컴플라이언스 판정기 P0 크래시 및 P1 오탐 회귀 테스트."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)


def run_detector(script, raw, ds, out, extra=None):
    env = dict(
        os.environ,
        PYTHONIOENCODING="utf-8",
        PYTHONDONTWRITEBYTECODE="1",
        AEGI_STD_RAW=raw,
        AEGI_STD_DATASET=ds,
        AEGI_STD_OUT=out,
    )
    if extra:
        env["AEGI_STD_SETTINGS_RAW"] = extra
    return subprocess.run(
        [sys.executable, os.path.join(HERE, script)],
        cwd=HERE,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


class StandardsQualityTest(unittest.TestCase):
    def test_gws_common_single_ou_and_dur_none_and_archived_user(self):
        import gws_common as G

        self.assertIsNone(G.dur(None))
        self.assertEqual(G.dur("3600s"), 3600)
        self.assertEqual(G.dur("3600.5s"), 3600)

        with tempfile.TemporaryDirectory() as work:
            raw, ds = os.path.join(work, "raw"), os.path.join(work, "ds")
            write_json(os.path.join(raw, "gws", "GW-20-0001.json"), {"payload": {"organizationUnits": []}})
            write_json(
                os.path.join(raw, "gws", "GW-03-0001.json"),
                {
                    "payload": {
                        "users": [
                            {"id": "u1", "primaryEmail": "a@example.com", "suspended": False, "archived": False, "isEnforcedIn2Sv": True},
                            {"id": "u2", "primaryEmail": "arch@example.com", "suspended": False, "archived": True, "isEnforcedIn2Sv": False},
                        ]
                    }
                },
            )
            write_json(os.path.join(ds, "objects.json"), [])
            r = G.Run(raw, os.path.join(HERE, "defs", "findings_unique_all.json"), ds, "CIS Google", {"4.1.1.3": "t"})
            r.enforced_2sv("4.1.1.3", lambda u: True, "2SV", "note")
            # archived 사용자는 제외되므로 fail이 아니라 unknown이어야 한다
            self.assertEqual(r.items["4.1.1.3"]["status"], "unknown")
            self.assertEqual([t["name"] for t in r.items["4.1.1.3"]["targets"]], ["a@example.com"])

    def test_gws_security_health_missing_mobiledevices_is_not_collected(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "gws", "GW-20-0001.json"), {"payload": {"organizationUnits": []}})
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("gws_security_health.py", raw, ds, out)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "gws_security_health.json"), encoding="utf-8"))
            mob = next(i for i in data["items"] if i["item_id"] == "Device management: Mobile inactivity reports")
            self.assertEqual(mob["status"], "not_collected")

    def test_sf_healthcheck_glob_and_informational_not_fail(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            # SFS-01-0001은 점수 파일(DurableId 없음), SFS-01-0002는 항목 파일(DurableId 있음)
            write_json(
                os.path.join(raw, "salesforce", "SFS-01-0001.json"),
                {"payload": {"records": [{"Score": 82}]}},
            )
            write_json(
                os.path.join(raw, "salesforce", "SFS-01-0002.json"),
                {
                    "payload": {
                        "records": [
                            {"DurableId": "HC-1", "Setting": "S1", "SettingGroup": "G1", "StandardValue": "On", "OrgValue": "On", "RiskType": "MEETS_STANDARD"},
                            {"DurableId": "HC-2", "Setting": "S2", "SettingGroup": "G1", "StandardValue": "Info", "OrgValue": "Custom", "RiskType": "INFORMATIONAL"},
                            {"DurableId": "HC-3", "Setting": "S3", "SettingGroup": "G1", "StandardValue": "On", "OrgValue": "Off", "RiskType": "HIGH_RISK"},
                        ]
                    }
                },
            )
            write_json(os.path.join(ds, "objects.json"), [{"fixture_key": "im:salesforce:Organization:00D1", "canonical": {"provider": "salesforce", "object_type": "Organization"}}])
            res = run_detector("sf_healthcheck.py", raw, ds, out, extra=raw)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "sf_healthcheck.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i["status"] for i in data["items"]}
            self.assertEqual(by_id["HC-1"], "pass")
            self.assertNotEqual(by_id["HC-2"], "fail", "INFORMATIONAL은 fail이면 안 된다")
            self.assertEqual(by_id["HC-3"], "fail")

    def test_github_docs_data_leaks_no_fake_verify_domain_and_no_ghs_crash(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "github", "GH-01-0001.json"), {"payload": {"id": 1, "login": "acme", "two_factor_requirement_enabled": True, "default_repository_permission": "read", "members_can_create_repositories": False, "members_can_delete_repositories": False, "deploy_keys_enabled_for_repositories": False}})
            write_json(os.path.join(raw, "github", "GH-05-0001.json"), {"collected_at": "2026-12-06T00:00:00Z", "payload": [{"id": 10, "name": "r1", "visibility": "private", "archived": False, "pushed_at": None}]})
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("github_docs_data_leaks.py", raw, ds, out, extra=raw)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "github_docs_data_leaks.json"), encoding="utf-8"))
            vd = next(i for i in data["items"] if i["item_id"] == "Prevent data leaks / verify domain")
            self.assertEqual(vd["status"], "not_collected", "GH-21이 없으면 하드코딩 pass가 아니라 not_collected여야 한다")

    def test_cis_github_multipage_repos_null_pushed_at_and_archived_skip(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "github", "GH-01-0001.json"), {"payload": {"id": 1, "login": "acme"}})
            write_json(os.path.join(raw, "github", "GH-05-0001.json"), {"collected_at": "2026-12-06T00:00:00Z", "payload": [{"id": 10, "name": "empty-repo", "visibility": "private", "archived": False, "pushed_at": None}]})
            write_json(os.path.join(raw, "github", "GH-05-0002.json"), {"collected_at": "2026-12-06T00:00:00Z", "payload": [{"id": 11, "name": "old-archived", "visibility": "private", "archived": True, "pushed_at": "2025-01-01T00:00:00Z"}]})
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("cis_github.py", raw, ds, out, extra=raw)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "cis_github.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i for i in data["items"]}
            # 1.2.7은 2페이지의 old-archived까지 모두 읽어야 한다
            names_127 = {t["name"] for t in by_id["1.2.7"]["targets"]}
            self.assertIn("old-archived", names_127)
            # 1.1.3 브랜치 보호는 archived 저장소를 제외해야 한다
            names_113 = {t["name"] for t in by_id["1.1.3"]["targets"]}
            self.assertNotIn("old-archived", names_113)

    def test_okta_stig_null_priority_stricter_thresholds_and_inactive_apps(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(
                os.path.join(raw, "okta", "OK-10-0001.json"),
                {
                    "payload": [
                        {
                            "id": "pol-pw",
                            "type": "PASSWORD",
                            "status": "ACTIVE",
                            "name": "Strict PW",
                            "settings": {"password": {"lockout": {"maxAttempts": 2}, "age": {"maxAgeDays": 30, "minAgeMinutes": 1440, "historyCount": 5}, "complexity": {"minLength": 16, "minUpperCase": 1, "minLowerCase": 1, "minNumber": 1, "minSymbol": 1, "dictionary": {"common": {"exclude": True}}}}},
                        },
                        {"id": "pol-so", "type": "OKTA_SIGN_ON", "status": "ACTIVE", "name": "Default Policy"},
                    ]
                },
            )
            write_json(
                os.path.join(raw, "okta", "OK-10-0002.json"),
                {
                    "request_params": {"policy": "pol-so"},
                    "payload": [
                        {"id": "r-null", "name": "Fallback", "status": "ACTIVE", "priority": None, "actions": {"signon": {"session": {"maxSessionIdleMinutes": 10, "maxSessionLifetimeMinutes": 720, "usePersistentCookie": False}}}},
                        {"id": "r-1", "name": "Strict Session", "status": "ACTIVE", "priority": 1, "actions": {"signon": {"session": {"maxSessionIdleMinutes": 10, "maxSessionLifetimeMinutes": 720, "usePersistentCookie": False}}}},
                    ],
                },
            )
            write_json(
                os.path.join(raw, "okta", "OK-07-0001.json"),
                {
                    "payload": [
                        {"id": "app-inactive", "label": "Old App", "status": "INACTIVE", "signOnMode": "SAML_2_0"},
                        {"id": "app-bm", "label": "Bookmark", "status": "ACTIVE", "signOnMode": "BOOKMARK"},
                    ]
                },
            )
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("okta_stig.py", raw, ds, out)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "okta_stig.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i["status"] for i in data["items"]}
            self.assertEqual(by_id["OKTA-APP-000170"], "pass", "maxAttempts=2는 3보다 엄격하므로 pass")
            self.assertEqual(by_id["OKTA-APP-000745"], "pass", "maxAgeDays=30은 60보다 엄격하므로 pass")
            self.assertEqual(by_id["OKTA-APP-000020"], "pass", "idle=10분은 15분보다 엄격하므로 pass")
            self.assertEqual(by_id["OKTA-APP-001665"], "pass", "lifetime=720분은 1080분보다 엄격하므로 pass")
            self.assertNotEqual(by_id["OKTA-APP-003244"], "fail", "INACTIVE/BOOKMARK 앱만 있으면 fail이 아니어야 한다")
            self.assertNotIn("OKTA-APP-001670", by_id, "미 국방부(DoD) 전용 Smart Card 항목은 제외되어야 한다")
            self.assertNotIn("OKTA-APP-001920", by_id, "미 국방부(DoD) 전용 Smart Card IdP 항목은 제외되어야 한다")

    def test_cis_gws_missing_session_duration_and_higher_alert_severity(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "gws", "GW-20-0001.json"), {"payload": {"organizationUnits": [{"parentOrgUnitPath": "/", "parentOrgUnitId": "id:root1"}]}})
            write_json(
                os.path.join(raw, "gws", "GW-24-0001.json"),
                {
                    "payload": {
                        "policies": [
                            {"name": "p1", "policyQuery": {"orgUnit": "orgUnits/root1", "sortOrder": 1}, "setting": {"type": "settings/security.session_controls", "value": {}}},
                            {"name": "p2", "policyQuery": {"orgUnit": "orgUnits/root1", "sortOrder": 1}, "setting": {"type": "settings/rule.system_defined_alerts", "value": {"displayName": "Suspicious login", "state": "ACTIVE", "action": {"alertCenterAction": {"alertCenterConfig": {"severity": "HIGH"}, "recipients": [{"allSuperAdmins": True}]}}}}},
                        ]
                    }
                },
            )
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("cis_gws.py", raw, ds, out)
            self.assertEqual(res.returncode, 0, res.stderr)
            data = json.load(open(os.path.join(out, "cis_gws.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i["status"] for i in data["items"]}
            self.assertNotEqual(by_id["4.2.4.1"], "pass", "webSessionDuration 미설정이 0s로 pass되면 안 된다")
            self.assertEqual(by_id["6.6"], "pass", "LOW 요구 항목에 HIGH 설정은 더 엄격하므로 pass")

    def test_scuba_gws_excludes_us_federal_region_items(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "gws", "GW-20-0001.json"), {"payload": {"organizationUnits": [{"parentOrgUnitPath": "/", "parentOrgUnitId": "id:root1"}]}})
            write_json(
                os.path.join(raw, "gws", "GW-24-0001.json"),
                {"payload": {"policies": [{"name": "p1", "policyQuery": {"orgUnit": "orgUnits/root1", "sortOrder": 1}, "setting": {"type": "settings/data_regions.data_at_rest_region", "value": {"region": "KR"}}}]}},
            )
            write_json(os.path.join(ds, "objects.json"), [])
            res = run_detector("scuba_gws.py", raw, ds, out)
            self.assertEqual(res.returncode, 0, res.stderr)
            with open(os.path.join(out, "scuba_gws.json"), encoding="utf-8") as fp:
                data = json.load(fp)
            by_id = {i["item_id"]: i["status"] for i in data["items"]}
            self.assertNotIn("GWS.COMMONCONTROLS.15.1", by_id, "미국 연방 US 리전 전용 항목은 제외되어야 한다")
            self.assertNotIn("GWS.COMMONCONTROLS.15.2", by_id, "미국 연방 보조 데이터 저장소 항목은 제외되어야 한다")

    def test_aegi_common_okta_staged_not_treated_as_suspended(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(ds, "objects.json"), [])
            write_json(
                os.path.join(raw, "okta", "OK-02-0001.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "payload": [
                        {"id": "u-staged", "status": "STAGED", "created": "2026-12-01T00:00:00Z", "profile": {"email": "newhire@example.com", "login": "newhire@example.com"}},
                        {"id": "u-susp", "status": "SUSPENDED", "created": "2026-01-01T00:00:00Z", "profile": {"email": "former@example.com", "login": "former@example.com"}},
                    ],
                },
            )
            env = dict(os.environ, PYTHONIOENCODING="utf-8", AEGI_STD_RAW=raw, AEGI_STD_DATASET=ds, AEGI_STD_OUT=out)
            res = subprocess.run(
                [sys.executable, "-c", "import json, aegi_common as A; accs, _ = A.okta_accounts(); print(json.dumps({a.name: a.active for a in accs}))"],
                cwd=HERE, env=env, capture_output=True, text=True, encoding="utf-8",
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            by_name = json.loads(res.stdout)
            self.assertTrue(by_name["newhire@example.com"], "STAGED 계정은 IdP 정지(퇴사자)로 취급하면 안 된다")
            self.assertFalse(by_name["former@example.com"])

    def test_build_standard_results_call_id_matches_rg_gw(self):
        import build_standard_results as B

        found = B.CALL_ID.findall("RG-GW-directory.mobiledevices.list 와 GW-24")
        self.assertIn("RG-GW-directory.mobiledevices.list", found)
        self.assertIn("GW-24", found)


if __name__ == "__main__":
    unittest.main()
