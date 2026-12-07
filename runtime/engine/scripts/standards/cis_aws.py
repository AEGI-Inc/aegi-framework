"""CIS Amazon Web Services Foundations Benchmark v3.0.0 핵심 항목 판정기.
수집 원본(AWS-02~06)만 읽어 판정하며, 선택하지 않은 수집 묶음(원본 없음)은 not_collected 로 남긴다.
사용: run_all.py 가 부른다(README.md)
"""
import std_paths as P
import collections
import datetime
import glob
import json
import os
import urllib.parse

RAW, DS, OUT = P.RAW, P.DS, P.out("cis_aws")
STD = "CIS Amazon Web Services Foundations Benchmark v3.0.0"
KEY_ROTATION_DAYS = int(os.environ.get("AEGI_AWS_KEY_MAX_AGE_DAYS") or 90)


def load_aws(call, kind=None):
    out = []
    for f in sorted(glob.glob(os.path.join(RAW, "aws", f"{call}-*.json"))):
        with open(f, encoding="utf-8") as fp:
            env = json.load(fp)
        rp = env.get("request_params") or {}
        if kind is not None and rp.get("kind") != kind:
            continue
        out.append((rp, env.get("payload"), env))
    return out


def parse_iso(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        ts = float(v)
        if ts > 1e12:
            ts /= 1000.0
        return datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc)
    s = str(v).strip()
    if s.replace(".", "", 1).isdigit():
        ts = float(s)
        if ts > 1e12:
            ts /= 1000.0
        return datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc)
    try:
        t = datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
        if t.tzinfo is None:
            t = t.replace(tzinfo=datetime.timezone.utc)
        return t
    except ValueError:
        return None


def as_list(v):
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def parse_policy_doc(raw_doc):
    if isinstance(raw_doc, dict):
        return raw_doc
    if isinstance(raw_doc, str):
        for candidate in (raw_doc, urllib.parse.unquote(raw_doc)):
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                pass
    return None


def has_full_admin_statement(doc):
    if not isinstance(doc, dict):
        return False
    for stmt in as_list(doc.get("Statement")):
        if not isinstance(stmt, dict) or stmt.get("Effect") != "Allow":
            continue
        actions = as_list(stmt.get("Action"))
        resources = as_list(stmt.get("Resource"))
        if "*" in actions and "*" in resources:
            return True
    return False


def sg_allows_port(ip_perms, cidr_key, cidr_val, target_ports):
    matched = []
    for perm in as_list(ip_perms):
        if not isinstance(perm, dict):
            continue
        proto = str(perm.get("IpProtocol", "")).lower()
        ranges = perm.get("IpRanges") if cidr_key == "CidrIp" else perm.get("Ipv6Ranges")
        cidrs = [r.get(cidr_key) for r in as_list(ranges) if isinstance(r, dict)]
        if cidr_val not in cidrs:
            continue
        if proto == "-1":
            matched.extend(target_ports)
            continue
        if proto in ("tcp", "6"):
            fp = perm.get("FromPort")
            tp = perm.get("ToPort")
            if fp is None or tp is None:
                continue
            for port in target_ports:
                if int(fp) <= port <= int(tp):
                    matched.append(port)
    return sorted(set(matched))


def main():
    with open(os.path.join(DS, "objects.json"), encoding="utf-8") as fp:
        keys = {o["fixture_key"] for o in json.load(fp)}

    def tkey(obj_type, obj_id):
        k = f"im:aws:{obj_type}:{obj_id}"
        return {"key": k, "in_graph": k in keys}

    def worst(ts):
        order = {"fail": 3, "unknown": 2, "pass": 1}
        return max((t["status"] for t in ts), key=lambda s: order[s]) if ts else "pass"

    items = []

    def emit(iid, title, fid, status, rule, threshold="", targets=(), note=""):
        items.append({
            "item_id": iid,
            "title": title,
            "finding_id": fid,
            "status": status,
            "threshold": threshold,
            "rule": rule,
            "targets": list(targets),
            "note": note,
        })

    # 기준 시각: AWS-02 또는 전체 AWS 원본 중 가장 늦은 collected_at
    all_envs = [env for call in ("AWS-01", "AWS-02", "AWS-03", "AWS-04", "AWS-05", "AWS-06") for _, _, env in load_aws(call)]
    collected_times = [t for env in all_envs if (t := parse_iso(env.get("collected_at"))) is not None]
    now = max(collected_times) if collected_times else datetime.datetime.now(datetime.timezone.utc)

    # ---- 1.13 & 1.14: IAM 활성 액세스 키 개수(<=1) 및 회전 주기(<=90일) ----
    key_pages = load_aws("AWS-02", "access_keys")
    user_pages = load_aws("AWS-02", "users")
    role_pages = load_aws("AWS-02", "roles")
    user_id_by_name = {
        u["UserName"]: u["UserId"]
        for _, pl, _ in user_pages
        if isinstance(pl, dict)
        for u in as_list(pl.get("Users"))
        if isinstance(u, dict) and u.get("UserName") and u.get("UserId")
    }
    role_id_by_name = {
        r["RoleName"]: r["RoleId"]
        for _, pl, _ in role_pages
        if isinstance(pl, dict)
        for r in as_list(pl.get("Roles"))
        if isinstance(r, dict) and r.get("RoleName") and r.get("RoleId")
    }
    if not key_pages and not user_pages:
        emit("1.13", "IAM 사용자 활성 액세스 키 1개 이하 유지", "aws-cis-1.13", "not_collected",
             {"source": "AWS-02 IAM ListAccessKeys", "field": "Status", "condition": "활성 키 <= 1", "combine": "사용자별"},
             "활성 키 1개 이하", note="AWS-02 IAM 원본이 수집에 없다")
        emit("1.14", f"IAM 액세스 키 {KEY_ROTATION_DAYS}일 이내 교체", "aws-cis-1.14", "not_collected",
             {"source": "AWS-02 IAM ListAccessKeys", "field": "CreateDate, Status", "condition": f"<= {KEY_ROTATION_DAYS}일", "combine": "활성 키별"},
             f"{KEY_ROTATION_DAYS}일 이하", note="AWS-02 IAM 원본이 수집에 없다")
    else:
        active_by_user = collections.defaultdict(list)
        all_active_keys = []
        for rp, pl, _ in key_pages:
            if not isinstance(pl, dict):
                continue
            rows = pl.get("AccessKeyMetadata") or (pl.get("AccessKeyMetadata", {}).get("member") if isinstance(pl.get("AccessKeyMetadata"), dict) else [])
            for k in as_list(rows):
                if not isinstance(k, dict) or k.get("Status") != "Active":
                    continue
                uname = k.get("UserName") or rp.get("user_name") or ""
                active_by_user[uname].append(k)
                all_active_keys.append((uname, k))

        ts_113 = [
            {**tkey("IAMUser", user_id_by_name.get(u, u)), "name": u, "value": len(ks), "status": "pass" if len(ks) <= 1 else "fail"}
            for u, ks in sorted(active_by_user.items())
        ]
        emit("1.13", "IAM 사용자 활성 액세스 키 1개 이하 유지", "aws-cis-1.13", worst(ts_113),
             {"source": "AWS-02 IAM ListAccessKeys", "field": "AccessKeyMetadata[].Status", "condition": "사용자당 Active 키 <= 1", "combine": "활성 키가 2개 이상인 사용자가 있으면 위반"},
             "사용자당 활성 키 1개 이하", ts_113)

        ts_114 = []
        for uname, k in all_active_keys:
            kid = k.get("AccessKeyId", "")
            created = parse_iso(k.get("CreateDate"))
            if created is None:
                ts_114.append({**tkey("AccessKey", kid), "name": f"{uname}/{kid}", "value": None, "status": "unknown"})
            else:
                age = max(0, (now - created).days)
                st = "pass" if age <= KEY_ROTATION_DAYS else "fail"
                ts_114.append({**tkey("AccessKey", kid), "name": f"{uname}/{kid}", "value": {"age_days": age, "created": k.get("CreateDate")}, "status": st})
        emit("1.14", f"IAM 액세스 키 {KEY_ROTATION_DAYS}일 이내 교체", "aws-cis-1.14", worst(ts_114),
             {"source": "AWS-02 IAM ListAccessKeys", "field": "AccessKeyMetadata[].CreateDate", "condition": f"경과 일수 <= {KEY_ROTATION_DAYS}", "combine": "활성 키 하나라도 초과하면 위반"},
             f"{KEY_ROTATION_DAYS}일 이하", ts_114)

    # ---- 1.15: IAM 사용자는 그룹을 통해서만 권한 부여 (직접 정책 연결 금지) ----
    u_att_pages = load_aws("AWS-02", "user_attached_policies")
    u_inl_pages = load_aws("AWS-02", "user_inline_policies")
    if not u_att_pages and not u_inl_pages and not user_pages:
        emit("1.15", "IAM 사용자 직접 정책 연결 금지", "aws-cis-1.15", "not_collected",
             {"source": "AWS-02 IAM ListAttachedUserPolicies, ListUserPolicies", "field": "AttachedPolicies, PolicyNames", "condition": "0개", "combine": "사용자별"},
             "직접 정책 0개", note="AWS-02 IAM 원본이 수집에 없다")
    else:
        direct_by_user = collections.defaultdict(list)
        for rp, pl, _ in u_att_pages:
            u = rp.get("user_name") or ""
            if isinstance(pl, dict):
                for pol in as_list(pl.get("AttachedPolicies")):
                    if isinstance(pol, dict):
                        direct_by_user[u].append(pol.get("PolicyName") or pol.get("PolicyArn") or "")
        for rp, pl, _ in u_inl_pages:
            u = rp.get("user_name") or ""
            if isinstance(pl, dict):
                for pname in as_list(pl.get("PolicyNames")):
                    if isinstance(pname, str):
                        direct_by_user[u].append(pname)
        all_users = sorted({
            u.get("UserName")
            for _, pl, _ in user_pages
            if isinstance(pl, dict)
            for u in as_list(pl.get("Users"))
            if isinstance(u, dict) and u.get("UserName")
        } | set(direct_by_user.keys()))
        ts_115 = [
            {**tkey("IAMUser", user_id_by_name.get(u, u)), "name": u, "value": direct_by_user.get(u, []), "status": "pass" if not direct_by_user.get(u) else "fail"}
            for u in all_users
        ]
        emit("1.15", "IAM 사용자 직접 정책 연결 금지", "aws-cis-1.15", worst(ts_115),
             {"source": "AWS-02 IAM ListAttachedUserPolicies, ListUserPolicies", "field": "AttachedPolicies, PolicyNames", "condition": "직접 연결 정책 0개", "combine": "사용자에 직접 정책이 있으면 위반"},
             "직접 정책 0개", ts_115)

    # ---- 1.16: 전체 관리자 권한(Action:* Resource:*) IAM 정책 금지 ----
    pol_pages = (
        load_aws("AWS-02", "managed_policy_version")
        + load_aws("AWS-02", "user_inline_policy")
        + load_aws("AWS-02", "role_inline_policy")
        + load_aws("AWS-02", "group_inline_policy")
    )
    if not pol_pages and not user_pages:
        emit("1.16", "전체 관리자 와일드카드 IAM 정책 제한", "aws-cis-1.16", "not_collected",
             {"source": "AWS-02 IAM PolicyDocument", "field": "Statement[].Action, Resource", "condition": "Allow + * + * 없음", "combine": "정책별"},
             "와일드카드 관리자 정책 0개", note="AWS-02 IAM 정책 원본이 수집에 없다")
    else:
        ts_116 = []
        for rp, pl, _ in pol_pages:
            if not isinstance(pl, dict):
                continue
            raw_doc = (
                pl.get("Document")
                or ((pl.get("PolicyVersion") or {}).get("Document") if isinstance(pl.get("PolicyVersion"), dict) else None)
                or pl.get("PolicyDocument")
            )
            doc = parse_policy_doc(raw_doc)
            if doc is None:
                continue
            is_admin = has_full_admin_statement(doc)
            if rp.get("kind") == "managed_policy_version":
                pid = rp.get("policy_arn") or rp.get("policy_name") or ""
                pname = rp.get("policy_name") or pid
                ref = tkey("IAMPolicy", pid)
            elif rp.get("role_name"):
                owner = rp["role_name"]
                pname = f"{owner}/{rp.get('policy_name', '')}"
                ref = tkey("IAMRole", role_id_by_name.get(owner, owner))
            else:
                owner = rp.get("user_name") or rp.get("group_name") or ""
                pname = f"{owner}/{rp.get('policy_name', '')}"
                ref = tkey("IAMUser", user_id_by_name.get(owner, owner))
            ts_116.append({**ref, "name": pname, "value": "Allow *:*" if is_admin else "scoped", "status": "fail" if is_admin else "pass"})
        st_116 = worst(ts_116) if ts_116 else ("unknown" if pol_pages else "pass")
        emit("1.16", "전체 관리자 와일드카드 IAM 정책 제한", "aws-cis-1.16", st_116,
             {"source": "AWS-02 IAM PolicyDocument", "field": "Statement[].Effect, Action, Resource", "condition": "Allow Action:* Resource:* 없음", "combine": "하나라도 해당하면 위반"},
             "와일드카드 관리자 정책 0개", ts_116)

    # ---- 2.1.4: S3 버킷 퍼블릭 액세스 차단(Block Public Access) 4종 활성화 ----
    s3_bucket_pages = load_aws("AWS-05", "buckets")
    s3_pab_pages = load_aws("AWS-05", "bucket_public_access_block")
    if not s3_bucket_pages and not s3_pab_pages:
        emit("2.1.4", "S3 버킷 퍼블릭 액세스 차단 활성화", "aws-cis-2.1.4", "not_collected",
             {"source": "AWS-05 S3 GetPublicAccessBlock", "field": "BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy, RestrictPublicBuckets", "condition": "4개 모두 true", "combine": "버킷별"},
             "4개 차단 옵션 모두 true", note="AWS-05 S3 원본이 수집에 없다")
    else:
        pab_by_bucket = {}
        for rp, pl, _ in s3_pab_pages:
            b = rp.get("bucket")
            if b and isinstance(pl, dict):
                pab_by_bucket[b] = pl
        buckets = sorted({
            b.get("Name")
            for _, pl, _ in s3_bucket_pages
            if isinstance(pl, dict)
            for b in as_list(pl.get("Buckets"))
            if isinstance(b, dict) and b.get("Name")
        } | set(pab_by_bucket.keys()))
        ts_214 = []
        for b in buckets:
            pab = pab_by_bucket.get(b)
            if pab is None:
                ts_214.append({**tkey("S3Bucket", b), "name": b, "value": "미수집", "status": "unknown"})
            elif not pab.get("configured"):
                ts_214.append({**tkey("S3Bucket", b), "name": b, "value": {"configured": False}, "status": "fail"})
            else:
                flags = {k: bool(pab.get(k)) for k in ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")}
                st = "pass" if all(flags.values()) else "fail"
                ts_214.append({**tkey("S3Bucket", b), "name": b, "value": flags, "status": st})
        emit("2.1.4", "S3 버킷 퍼블릭 액세스 차단 활성화", "aws-cis-2.1.4", worst(ts_214),
             {"source": "AWS-05 S3 GetPublicAccessBlock", "field": "BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy, RestrictPublicBuckets", "condition": "configured == true 이고 4개 모두 true", "combine": "버킷 하나라도 어기면 위반"},
             "4개 차단 옵션 모두 true", ts_214)

    # ---- 2.3.1 & 2.3.3: RDS 스토리지 암호화 & 퍼블릭 액세스 비활성화 ----
    rds_pages = load_aws("AWS-04", "db_instances")
    if not rds_pages:
        emit("2.3.1", "RDS DB 인스턴스 스토리지 암호화 활성화", "aws-cis-2.3.1", "not_collected",
             {"source": "AWS-04 RDS DescribeDBInstances", "field": "StorageEncrypted", "condition": "== true", "combine": "인스턴스별"},
             "StorageEncrypted = true", note="AWS-04 RDS 원본이 수집에 없다")
        emit("2.3.3", "RDS DB 인스턴스 퍼블릭 액세스 비활성화", "aws-cis-2.3.3", "not_collected",
             {"source": "AWS-04 RDS DescribeDBInstances", "field": "PubliclyAccessible", "condition": "== false", "combine": "인스턴스별"},
             "PubliclyAccessible = false", note="AWS-04 RDS 원본이 수집에 없다")
    else:
        dbs = [d for _, pl, _ in rds_pages if isinstance(pl, dict) for d in as_list(pl.get("DBInstances")) if isinstance(d, dict) and d.get("DBInstanceIdentifier")]
        ts_231 = [
            {**tkey("RDSInstance", d["DBInstanceIdentifier"]), "name": d["DBInstanceIdentifier"], "value": d.get("StorageEncrypted"), "status": "pass" if d.get("StorageEncrypted") is True else "fail"}
            for d in dbs
        ]
        emit("2.3.1", "RDS DB 인스턴스 스토리지 암호화 활성화", "aws-cis-2.3.1", worst(ts_231),
             {"source": "AWS-04 RDS DescribeDBInstances", "field": "StorageEncrypted", "condition": "== true", "combine": "인스턴스 하나라도 미암호화면 위반"},
             "StorageEncrypted = true", ts_231)

        ts_233 = [
            {**tkey("RDSInstance", d["DBInstanceIdentifier"]), "name": d["DBInstanceIdentifier"], "value": d.get("PubliclyAccessible"), "status": "pass" if d.get("PubliclyAccessible") is False else "fail"}
            for d in dbs
        ]
        emit("2.3.3", "RDS DB 인스턴스 퍼블릭 액세스 비활성화", "aws-cis-2.3.3", worst(ts_233),
             {"source": "AWS-04 RDS DescribeDBInstances", "field": "PubliclyAccessible", "condition": "== false", "combine": "인스턴스 하나라도 공개면 위반"},
             "PubliclyAccessible = false", ts_233)

    # ---- 5.2 & 5.3: EC2 보안 그룹 0.0.0.0/0 및 ::/0 원격 관리 포트(22, 3389) 차단 ----
    sg_pages = load_aws("AWS-03", "security_groups")
    if not sg_pages:
        emit("5.2", "EC2 보안 그룹 IPv4 원격 관리 포트 전체 개방 금지", "aws-cis-5.2", "not_collected",
             {"source": "AWS-03 EC2 DescribeSecurityGroups", "field": "IpPermissions.IpRanges", "condition": "0.0.0.0/0 에 포트 22, 3389 없음", "combine": "보안 그룹별"},
             "0.0.0.0/0 포트 22, 3389 차단", note="AWS-03 EC2 보안 그룹 원본이 수집에 없다")
        emit("5.3", "EC2 보안 그룹 IPv6 원격 관리 포트 전체 개방 금지", "aws-cis-5.3", "not_collected",
             {"source": "AWS-03 EC2 DescribeSecurityGroups", "field": "IpPermissions.Ipv6Ranges", "condition": "::/0 에 포트 22, 3389 없음", "combine": "보안 그룹별"},
             "::/0 포트 22, 3389 차단", note="AWS-03 EC2 보안 그룹 원본이 수집에 없다")
    else:
        sgs = [g for _, pl, _ in sg_pages if isinstance(pl, dict) for g in as_list(pl.get("SecurityGroups")) if isinstance(g, dict) and g.get("GroupId")]
        ts_52, ts_53 = [], []
        for g in sgs:
            gid = g["GroupId"]
            gname = g.get("GroupName") or gid
            v4_open = sg_allows_port(g.get("IpPermissions"), "CidrIp", "0.0.0.0/0", [22, 3389])
            v6_open = sg_allows_port(g.get("IpPermissions"), "CidrIpv6", "::/0", [22, 3389])
            ts_52.append({**tkey("SecurityGroup", gid), "name": gname, "value": v4_open, "status": "fail" if v4_open else "pass"})
            ts_53.append({**tkey("SecurityGroup", gid), "name": gname, "value": v6_open, "status": "fail" if v6_open else "pass"})
        emit("5.2", "EC2 보안 그룹 IPv4 원격 관리 포트 전체 개방 금지", "aws-cis-5.2", worst(ts_52),
             {"source": "AWS-03 EC2 DescribeSecurityGroups", "field": "IpPermissions.IpRanges", "condition": "0.0.0.0/0 에 포트 22, 3389 허용 없음", "combine": "보안 그룹 하나라도 허용하면 위반"},
             "0.0.0.0/0 포트 22, 3389 차단", ts_52)
        emit("5.3", "EC2 보안 그룹 IPv6 원격 관리 포트 전체 개방 금지", "aws-cis-5.3", worst(ts_53),
             {"source": "AWS-03 EC2 DescribeSecurityGroups", "field": "IpPermissions.Ipv6Ranges", "condition": "::/0 에 포트 22, 3389 허용 없음", "combine": "보안 그룹 하나라도 허용하면 위반"},
             "::/0 포트 22, 3389 차단", ts_53)

    # ---- Lambda Function URL 무인증(AuthType=NONE) 공개 노출 점검 ----
    fn_url_pages = load_aws("AWS-06", "function_url_configs")
    fn_pages = load_aws("AWS-06", "functions")
    if not fn_url_pages and not fn_pages:
        emit("6.1", "Lambda Function URL 무인증 공개 노출 제한", "aws-cis-6.1", "not_collected",
             {"source": "AWS-06 Lambda ListFunctionUrlConfigs", "field": "AuthType", "condition": "!= NONE", "combine": "Function URL 별"},
             "AuthType = AWS_IAM", note="AWS-06 Lambda 원본이 수집에 없다")
    else:
        ts_61 = []
        for rp, pl, _ in fn_url_pages:
            if not isinstance(pl, dict):
                continue
            fn_name = rp.get("function_name") or ""
            for cfg in as_list(pl.get("FunctionUrlConfigs")):
                if not isinstance(cfg, dict):
                    continue
                auth_type = cfg.get("AuthType")
                st = "fail" if auth_type == "NONE" else "pass"
                ts_61.append({**tkey("LambdaFunction", fn_name), "name": fn_name, "value": {"AuthType": auth_type, "FunctionUrl": cfg.get("FunctionUrl")}, "status": st})
        emit("6.1", "Lambda Function URL 무인증 공개 노출 제한", "aws-cis-6.1", worst(ts_61),
             {"source": "AWS-06 Lambda ListFunctionUrlConfigs", "field": "FunctionUrlConfigs[].AuthType", "condition": "AuthType != NONE", "combine": "무인증 공개 URL 이 하나라도 있으면 위반"},
             "AuthType != NONE", ts_61)

    res = {
        "standard": STD,
        "tier": 1,
        "provider": "aws",
        "raw_run": os.path.basename(RAW.rstrip("\\/")),
        "items": items,
    }
    with open(OUT, "w", encoding="utf-8") as fp:
        json.dump(res, fp, ensure_ascii=False, indent=1)
    print(len(items), "items", dict(collections.Counter(i["status"] for i in items)))


if __name__ == "__main__":
    main()
