#!/usr/bin/env bash
set -euo pipefail

fail() { printf '%s\n' "$*" >&2; exit 1; }

[[ "${GITHUB_REF:-}" == refs/heads/main ]] || fail 'Release must run from main.'
[[ "${EXPECTED_MAIN_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail 'Supply the full main commit SHA.'
[[ "${GITHUB_SHA:-}" == "$EXPECTED_MAIN_SHA" ]] || fail 'The workflow revision differs from the requested commit.'
[[ -n "${CLOUDFLARE_API_TOKEN:-}" ]] || fail 'No CI deployment credential is configured.'
[[ -n "${RUNNER_TEMP:-}" && -n "${GITHUB_STEP_SUMMARY:-}" ]] || fail 'GitHub Actions temporary storage is required.'

current_main() { gh api repos/CUNY-AI-Lab/hauntologies-nyc/commits/main --jq .sha; }
[[ "$(current_main)" == "$EXPECTED_MAIN_SHA" ]] || fail 'Main changed before preflight.'
[[ "$(git rev-parse HEAD)" == "$EXPECTED_MAIN_SHA" ]] || fail 'Checkout differs from the requested commit.'
git diff --quiet && git diff --cached --quiet || fail 'Tracked source changed during the build.'

umask 077
workdir=$(mktemp -d "${RUNNER_TEMP}/hauntologies-release.XXXXXX")
trap 'rm -rf "$workdir"' EXIT
wrangler=./node_modules/.bin/wrangler
config=dist/server/wrangler.live.json
check=scripts/check-code-only-release.mjs
origin=https://hauntologies-nyc.ailab-452.workers.dev

# A new version UUID can take a few seconds to appear in the Workers API.
snapshot_version() {
  local id=$1 attempt
  for attempt in {1..8}; do
    if "$wrangler" versions view "$id" --name hauntologies-nyc --json > "$workdir/version.json"; then
      node "$check" snapshot "$config" < "$workdir/version.json"
      return
    fi
    if (( attempt < 8 )); then sleep 5; fi
  done
  return 1
}

# No deploy-time build command, resource provisioning, or schema migration is allowed.
node "$check" config "$config"
"$wrangler" deployments status --name hauntologies-nyc --json > "$workdir/before-deployment.json"
before_id=$(jq -er '.versions | select(length == 1 and .[0].percentage == 100) | .[0].version_id' "$workdir/before-deployment.json")
snapshot_version "$before_id" > "$workdir/before.json"
before_tag=$(jq -er '.tag' "$workdir/before.json")
git rev-parse --verify "${before_tag}^{commit}" >/dev/null || fail 'The serving version has no resolvable source tag.'
git diff --quiet "$before_tag" "$EXPECTED_MAIN_SHA" -- drizzle ':(glob)**/migrations/**' || fail 'Migration changes need separate review before release.'

if [[ "${GITHUB_EVENT_NAME:-}" == push ]]; then
  git diff --quiet "$before_tag" "$EXPECTED_MAIN_SHA" -- . ':(exclude)public/inventory.js' ':(exclude)tests/fixtures/catalog-source-count.json' ||
    fail 'Changes outside the catalog are awaiting release. Review them and dispatch the exact main revision.'
fi

printf 'Code-only release: prior Worker version `%s`, source `%s`, UTC `%s`.\n\nNo D1 schema, table counts, or Time Travel bookmark were checked. Database review remains separate.\n\n' "$before_id" "$before_tag" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_STEP_SUMMARY"
[[ "$(current_main)" == "$EXPECTED_MAIN_SHA" ]] || fail 'Main changed before deployment.'
expected_id=$before_id
jq -S '.bindings' "$workdir/before.json" > "$workdir/bindings-before.json"
if [[ "$before_tag" == "$EXPECTED_MAIN_SHA" ]]; then
  printf 'The requested revision is already serving. Verifying its bindings and public assets.\n' >> "$GITHUB_STEP_SUMMARY"
else
  # With previews disabled, pinned Wrangler uploads a version without discovering the account's subdomain.
  account_id=$(jq -er '.account_id' "$config")
  route="https://api.cloudflare.com/client/v4/accounts/$account_id/workers/scripts/hauntologies-nyc/subdomain"
  printf 'Authorization: Bearer %s\n' "$CLOUDFLARE_API_TOKEN" |
    curl --fail --silent --show-error --max-time 20 --header @- "$route" |
    jq -e '.success == true and .result.enabled == true and .result.previews_enabled == false' >/dev/null ||
    fail 'Worker route or preview settings differ from the release contract.'

  receipt=$workdir/upload.jsonl
  WRANGLER_OUTPUT_FILE_PATH="$receipt" "$wrangler" versions upload --config "$config" --keep-vars --tag "$EXPECTED_MAIN_SHA" --message "Release $EXPECTED_MAIN_SHA" ||
    fail 'The Worker version upload did not complete. Inspect uploaded versions before retrying.'
  expected_id=$(jq -ers '
    map(select(.type == "version-upload")) | select(length == 1) | .[0]
    | select(.version == 1 and .worker_name == "hauntologies-nyc" and .worker_name_overridden != true)
    | .version_id | strings | select(test("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"))
  ' "$receipt") || fail 'Wrangler did not return one valid upload receipt for the intended Worker.'
  snapshot_version "$expected_id" > "$workdir/uploaded.json" ||
    fail 'Uploaded version failed its binding preflight.'
  jq -e --arg sha "$EXPECTED_MAIN_SHA" '.tag == $sha' "$workdir/uploaded.json" >/dev/null || fail 'Uploaded version has the wrong source tag.'
  jq -S '.bindings' "$workdir/uploaded.json" > "$workdir/bindings-uploaded.json"
  cmp -s "$workdir/bindings-before.json" "$workdir/bindings-uploaded.json" || fail 'Uploaded version bindings differ from the serving version.'

  [[ "$(current_main)" == "$EXPECTED_MAIN_SHA" ]] || fail 'Main changed before traffic promotion.'
  "$wrangler" deployments status --name hauntologies-nyc --json > "$workdir/current-deployment.json"
  jq -e --arg id "$before_id" '.versions | length == 1 and .[0].percentage == 100 and .[0].version_id == $id' "$workdir/current-deployment.json" >/dev/null ||
    fail 'The serving deployment changed during preflight. Inspect it before retrying.'
  # Traffic promotion needs only the Worker identity. Leave routes and non-versioned settings in place.
  jq '{name,account_id}' "$config" > "$workdir/traffic.json"
  if ! "$wrangler" versions deploy "${expected_id}@100" --config "$workdir/traffic.json" --yes --message "Release $EXPECTED_MAIN_SHA"; then
    printf 'Promotion of Worker version `%s` returned an error. Inspect serving traffic before retrying.\n\n' "$expected_id" >> "$GITHUB_STEP_SUMMARY"
    fail 'Deployment outcome uncertain. Inspect the serving version before retrying.'
  fi
  printf 'Traffic promotion submitted for Worker version `%s`.\n\n' "$expected_id" >> "$GITHUB_STEP_SUMMARY"
fi

after_id=''
for attempt in {1..12}; do
  "$wrangler" deployments status --name hauntologies-nyc --json > "$workdir/after-deployment.json"
  candidate=$(jq -r '.versions | if length == 1 and .[0].percentage == 100 then .[0].version_id else empty end' "$workdir/after-deployment.json")
  if [[ "$candidate" == "$expected_id" ]]; then
    if ! snapshot_version "$candidate" > "$workdir/after.json"; then
      fail 'Could not verify serving bindings or variables. Inspect the deployment before retrying.'
    fi
    if jq -e --arg sha "$EXPECTED_MAIN_SHA" '.tag == $sha' "$workdir/after.json" >/dev/null; then
      after_id=$candidate
      break
    fi
  fi
  sleep 5
done
[[ -n "$after_id" ]] || fail 'Could not confirm the serving version. Inspect the deployment before retrying.'
jq -S '.bindings' "$workdir/after.json" > "$workdir/bindings-after.json"
cmp -s "$workdir/bindings-before.json" "$workdir/bindings-after.json" || fail 'Worker bindings or variables changed after deployment. Inspect the deployment before retrying.'

curl --fail --silent --show-error --max-time 20 "$origin/api/access-status" > "$workdir/access.json"
jq -e '.enabled == true and .account_mode == "map" and .dashboard_enabled == false' "$workdir/access.json" >/dev/null || fail 'Account readiness did not match the release contract.'
code=$(curl --silent --show-error --max-time 20 -o "$workdir/signed-out.json" -w '%{http_code}' "$origin/api/contributor-roster")
[[ "$code" == 401 ]] || fail 'Signed-out roster protection did not return 401.'
# A serving version can reach the API before its assets reach this edge.
verify_public_asset() {
  local url=$1 prepared=$2 label=$3 attempt=0 timeout failure
  local deadline=$((SECONDS + 60))
  failure="Could not read $label from the public URL"
  while (( attempt < 12 )); do
    timeout=$((deadline - SECONDS))
    if (( timeout <= 0 )); then break; fi
    if (( timeout > 20 )); then timeout=20; fi
    attempt=$((attempt + 1))
    if curl --fail --silent --show-error --max-time "$timeout" -H 'Cache-Control: no-cache' "$url" -o "$workdir/public-readback"; then
      if cmp -s "$prepared" "$workdir/public-readback"; then
        if (( attempt > 1 )); then
          printf '%s matched the prepared file on read %s.\n' "$label" "$attempt" >> "$GITHUB_STEP_SUMMARY"
        fi
        return 0
      fi
      failure="Delivered $label differs from the prepared file"
    else
      failure="Could not read $label from the public URL"
    fi
    if (( attempt == 12 || SECONDS + 5 >= deadline )); then break; fi
    sleep 5
  done
  fail "$failure after $attempt reads."
}
verify_public_asset "$origin/" web/index.html 'map HTML'
for asset in app.js inventory.js contributions.js place-history.js account.js account-state.js record-editor.js edits.js map-plot.js contribution-preview.js style.css contribution-form.css registration-policy.js; do
  verify_public_asset "$origin/$asset" "dist/client/$asset" "$asset"
done
printf 'Serving Worker version: `%s` at source `%s`. Binding names and variable hashes were checked.\n' "$after_id" "$EXPECTED_MAIN_SHA" >> "$GITHUB_STEP_SUMMARY"
[[ "$(current_main)" == "$EXPECTED_MAIN_SHA" ]] || fail 'Main changed during the release; review the serving revision.'
