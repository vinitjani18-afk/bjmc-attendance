#!/usr/bin/env bash
set -euo pipefail

API_URL="$(sed -n "s/^const API_URL = '\\([^']*\\)';/\\1/p" app.js | head -n 1)"
if [[ -z "$API_URL" ]]; then
  echo "FAIL: could not read API_URL from app.js"
  exit 1
fi

health="$(curl -fsSL --max-time 20 "$API_URL")"
if [[ "$health" != *"BJMC Attendance backend is running."* ]]; then
  echo "FAIL: Apps Script health response was unexpected: $health"
  exit 1
fi
echo "PASS: live Apps Script deployment is reachable"

run_tag="$GITHUB_RUN_ID"
if [[ -z "$run_tag" ]]; then run_tag="local"; fi
request_id="bjmc_smoke_"$run_tag"_$(date +%s)"
callback="bjmcCallback_smoke_"$run_tag"_$(date +%s)"
payload="{\"requestId\":\"$request_id\",\"action\":\"adminVerify\",\"facultyKey\":\"intentionally-invalid-smoke-test-key\"}"

# This intentionally supplies an invalid faculty key. It does not alter attendance or reveal the real key.
curl -fsS --max-time 30 \
  -X POST \
  -H "Content-Type: text/plain;charset=UTF-8" \
  --data-binary "$payload" \
  "$API_URL" >/dev/null

for attempt in $(seq 1 20); do
  response="$(curl -fsSL --max-time 20 --get \
    --data-urlencode "pollId=$request_id" \
    --data-urlencode "cb=$callback" \
    --data-urlencode "cachebust=$attempt" \
    "$API_URL")"

  if [[ "$response" == *'"pending":true'* ]]; then
    sleep 0.5
    continue
  fi

  if [[ "$response" == *"$callback("* && "$response" == *"Faculty access code is incorrect."* ]]; then
    echo "PASS: live POST handler executed faculty-key verification"
    echo "PASS: live one-time JSONP result polling returned the expected safe error"
    exit 0
  fi

  echo "FAIL: unexpected live backend response: $response"
  exit 1
done

echo "FAIL: backend did not place the POST result in the response cache"
exit 1
