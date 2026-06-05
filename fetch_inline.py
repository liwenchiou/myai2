import sys
import json
from curl_cffi import requests

def fetch_capacities(company_id, branch_id, group_size="2"):
    url = f"https://inline.app/api/booking-capacitiesV3?companyId={company_id}&branchId={branch_id}&groupSize={group_size}"
    
    headers = {
        "accept": "application/json, text/plain, */*",
        "accept-language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "referer": f"https://inline.app/booking/{company_id}/{branch_id}"
    }

    try:
        r = requests.get(url, headers=headers, impersonate="chrome", timeout=15)
        if r.status_code == 200:
            return r.json()
        else:
            return {"error": f"Status code {r.status_code}", "body": r.text[:500]}
    except Exception as e:
        return {"error": str(e)}

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: fetch_inline.py <company_id> <branch_id> [group_size]"}))
        sys.exit(1)
        
    company_id = sys.argv[1]
    branch_id = sys.argv[2]
    group_size = sys.argv[3] if len(sys.argv) > 3 else "2"
    
    data = fetch_capacities(company_id, branch_id, group_size)
    print(json.dumps(data, ensure_ascii=False))
