"""CIS AWS Foundations Benchmark v3.0.0 판정기(cis_aws.py) 및 run_all.py 통합 테스트."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)


class CisAwsTest(unittest.TestCase):
    def test_cis_aws_detects_violations_and_passes_clean_resources(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            # AWS-02: 실제 수집 형식 반영 (UserId/RoleId, CreateDate epoch 초, payload.Document)
            write_json(
                os.path.join(raw, "aws", "AWS-02-0001.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "users"},
                    "payload": {"Users": [{"UserId": "AIDAALICE1", "UserName": "alice"}, {"UserId": "AIDABOB1", "UserName": "bob"}]},
                },
            )
            write_json(
                os.path.join(raw, "aws", "AWS-02-0002.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "access_keys", "user_name": "alice"},
                    "payload": {
                        "AccessKeyMetadata": [
                            {"UserName": "alice", "AccessKeyId": "AKIAOLD1", "Status": "Active", "CreateDate": 1767225600},
                            {"UserName": "alice", "AccessKeyId": "AKIANEW2", "Status": "Active", "CreateDate": 1795132800},
                        ]
                    },
                },
            )
            write_json(
                os.path.join(raw, "aws", "AWS-02-0003.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "access_keys", "user_name": "bob"},
                    "payload": {
                        "AccessKeyMetadata": [
                            {"UserName": "bob", "AccessKeyId": "AKIABOB1", "Status": "Active", "CreateDate": 1794700800},
                            {"UserName": "bob", "AccessKeyId": "AKIABOB2", "Status": "Inactive", "CreateDate": 1704067200},
                        ]
                    },
                },
            )
            write_json(
                os.path.join(raw, "aws", "AWS-02-0004.json"),
                {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "user_attached_policies", "user_name": "alice"}, "payload": {"AttachedPolicies": [{"PolicyName": "ReadOnlyAccess"}]}},
            )
            write_json(
                os.path.join(raw, "aws", "AWS-02-0005.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "managed_policy_version", "policy_arn": "arn:aws:iam::111122223333:policy/OverAdmin", "policy_name": "OverAdmin"},
                    "payload": {"Document": json.dumps({"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Action": "*", "Resource": "*"}]})},
                },
            )
            # AWS-03: 보안 그룹 (sg-bad는 0.0.0.0/0 SSH 22 허용, ::/0 미허용)
            write_json(
                os.path.join(raw, "aws", "AWS-03-0001.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "security_groups", "region": "ap-northeast-2"},
                    "payload": {
                        "SecurityGroups": [
                            {"GroupId": "sg-bad", "GroupName": "ssh-open", "IpPermissions": [{"IpProtocol": "tcp", "FromPort": 22, "ToPort": 22, "IpRanges": [{"CidrIp": "0.0.0.0/0"}], "Ipv6Ranges": []}]},
                            {"GroupId": "sg-ok", "GroupName": "web-only", "IpPermissions": [{"IpProtocol": "tcp", "FromPort": 443, "ToPort": 443, "IpRanges": [{"CidrIp": "0.0.0.0/0"}], "Ipv6Ranges": [{"CidrIpv6": "::/0"}]}]},
                        ]
                    },
                },
            )
            # AWS-04: RDS (db-1은 암호화됨+비공개, db-2는 미암호화+공개)
            write_json(
                os.path.join(raw, "aws", "AWS-04-0001.json"),
                {
                    "collected_at": "2026-12-06T00:00:00Z",
                    "request_params": {"kind": "db_instances", "region": "ap-northeast-2"},
                    "payload": {
                        "DBInstances": [
                            {"DBInstanceIdentifier": "db-ok", "StorageEncrypted": True, "PubliclyAccessible": False},
                            {"DBInstanceIdentifier": "db-bad", "StorageEncrypted": False, "PubliclyAccessible": True},
                        ]
                    },
                },
            )
            # AWS-05: S3 (b-ok는 4개 모두 true, b-bad는 미설정)
            write_json(
                os.path.join(raw, "aws", "AWS-05-0001.json"),
                {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "buckets"}, "payload": {"Buckets": [{"Name": "b-ok"}, {"Name": "b-bad"}]}},
            )
            write_json(
                os.path.join(raw, "aws", "AWS-05-0002.json"),
                {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "bucket_public_access_block", "bucket": "b-ok"}, "payload": {"configured": True, "BlockPublicAcls": True, "IgnorePublicAcls": True, "BlockPublicPolicy": True, "RestrictPublicBuckets": True}},
            )
            write_json(
                os.path.join(raw, "aws", "AWS-05-0003.json"),
                {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "bucket_public_access_block", "bucket": "b-bad"}, "payload": {"configured": False}},
            )
            # AWS-06: Lambda Function URL (AuthType=NONE)
            write_json(
                os.path.join(raw, "aws", "AWS-06-0001.json"),
                {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "function_url_configs", "function_name": "pub-fn"}, "payload": {"FunctionUrlConfigs": [{"AuthType": "NONE", "FunctionUrl": "https://example.lambda-url.ap-northeast-2.on.aws/"}]}},
            )
            write_json(
                os.path.join(ds, "objects.json"),
                [
                    {"fixture_key": "im:aws:IAMUser:AIDAALICE1"},
                    {"fixture_key": "im:aws:S3Bucket:b-bad"},
                    {"fixture_key": "im:aws:SecurityGroup:sg-bad"},
                ],
            )

            res = subprocess.run(
                [sys.executable, os.path.join(HERE, "run_all.py"), "--raw", raw, "--dataset", ds, "--out", out],
                cwd=HERE,
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            cis = json.load(open(os.path.join(out, "cis_aws.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i for i in cis["items"]}
            self.assertEqual(by_id["1.13"]["status"], "fail")
            # bob은 Active 1개+Inactive 1개이므로 pass
            bob_113 = next(t for t in by_id["1.13"]["targets"] if t["name"] == "bob")
            self.assertEqual(bob_113["status"], "pass")
            self.assertEqual(by_id["1.14"]["status"], "fail")
            self.assertEqual(by_id["1.15"]["status"], "fail")
            self.assertEqual(by_id["1.16"]["status"], "fail")
            self.assertEqual(by_id["2.1.4"]["status"], "fail")
            self.assertEqual(by_id["2.3.1"]["status"], "fail")
            self.assertEqual(by_id["2.3.3"]["status"], "fail")
            self.assertEqual(by_id["5.2"]["status"], "fail")
            self.assertEqual(by_id["5.3"]["status"], "pass")
            self.assertEqual(by_id["6.1"]["status"], "fail")
            # in_graph 키 대조 확인
            alice_113 = next(t for t in by_id["1.13"]["targets"] if t["name"] == "alice")
            self.assertTrue(alice_113["in_graph"])
            # standard_results.json 묶음에 AWS 기준이 정상 반영됐는지 확인
            with open(os.path.join(out, "standard_results.json"), encoding="utf-8") as fp:
                bundle = json.load(fp)
            stds = {s.get("name") or s.get("standard") for s in bundle.get("standards", [])}
            self.assertIn("CIS Amazon Web Services Foundations Benchmark v3.0.0", stds)

    def test_cis_aws_partial_bundle_marks_uncollected_services_not_collected(self):
        with tempfile.TemporaryDirectory() as work:
            raw, ds, out = os.path.join(work, "raw"), os.path.join(work, "ds"), os.path.join(work, "out")
            os.makedirs(out)
            write_json(os.path.join(raw, "aws", "AWS-02-0001.json"), {"collected_at": "2026-12-06T00:00:00Z", "request_params": {"kind": "users"}, "payload": {"Users": []}})
            write_json(os.path.join(ds, "objects.json"), [])
            env = dict(os.environ, PYTHONIOENCODING="utf-8", AEGI_STD_RAW=raw, AEGI_STD_DATASET=ds, AEGI_STD_OUT=out)
            res = subprocess.run([sys.executable, os.path.join(HERE, "cis_aws.py")], cwd=HERE, env=env, capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(res.returncode, 0, res.stderr)
            cis = json.load(open(os.path.join(out, "cis_aws.json"), encoding="utf-8"))
            by_id = {i["item_id"]: i["status"] for i in cis["items"]}
            self.assertEqual(by_id["2.1.4"], "not_collected")
            self.assertEqual(by_id["2.3.1"], "not_collected")
            self.assertEqual(by_id["5.2"], "not_collected")
            self.assertEqual(by_id["6.1"], "not_collected")


if __name__ == "__main__":
    unittest.main()
