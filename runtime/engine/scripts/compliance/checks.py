"""Common compliance checks. Add checks here without changing the transport."""
import json
import sys
from admin_auth_compliance import evaluate as evaluate_admin_auth, wants as wants_admin_auth
from admin_privilege_alert import evaluate as evaluate_admin_privilege_alert, wants as wants_admin_privilege_alert

CHECKS = {"admin_auth": {"version": "1", "evaluate": evaluate_admin_auth, "wants": wants_admin_auth},
          "admin_privilege_alert": {"version": "1", "evaluate": evaluate_admin_privilege_alert, "wants": wants_admin_privilege_alert}}

def run_check(check_id, objects, policy):
    if check_id not in CHECKS or not isinstance(objects, list) or not isinstance(policy, dict):
        raise ValueError("invalid_check_input")
    return CHECKS[check_id]["evaluate"](objects, policy)

def read_request(stream):
    """{check, policy, objects} 를 읽는다.

    worker.ts 는 머리 `{"check":..,"policy":..,"objects":[` 뒤에 객체를 한 줄에 하나씩 쓴다(앞에 쉼표, 끝 줄은 `]}`).
    이때는 한 줄씩 읽으며 검사가 읽는 객체(wants)만 남겨, 수백 MB 입력 전체를 메모리에 올리지 않는다.
    한 줄 전체가 JSON 이면(예전 입력) 그대로 읽는다.
    """
    first = stream.readline()
    try:
        request = json.loads(first + stream.read()) if not first.rstrip().endswith('"objects":[') else None
    except ValueError:
        raise ValueError("invalid_check_input")
    if request is not None:
        return request["check"], request["objects"], request["policy"]
    head = json.loads(first.rstrip() + "]}")
    check = head.get("check")
    if check not in CHECKS:
        raise ValueError("invalid_check_input")
    wants = CHECKS[check]["wants"]
    objects = []
    for line in stream:
        line = line.strip()
        if line.startswith(","):
            line = line[1:]
        if not line or line == "]}":
            continue
        item = json.loads(line)
        if wants(item):
            objects.append(item)
    return check, objects, head.get("policy")


if __name__ == "__main__":
    check, objects, policy = read_request(sys.stdin)
    json.dump({"check_version": CHECKS[check]["version"], "result": run_check(check, objects, policy)}, sys.stdout, ensure_ascii=False)
