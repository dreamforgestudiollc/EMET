#!/usr/bin/env sh
# Run the EMET Console TLA+ models, the condense model, the sub-key
# session model, the close-gate model, the error-log read model, the
# startup load_id model, the client tag approval model, and the
# record-status model with TLC 1.7.4.
# The supersede mutant must report that LinkNeverChanges is violated.
# Fails on any invariant or property violation.
# Then runs the known-bad withdraw mutant and fails unless TLC exits
# non-zero and reports that WithdrawOnlyFromPending is violated.
# -workers 1 -deadlock.
set -eu

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
JAR="${TLC_JAR:-$ROOT/.tlc/tla2tools.jar}"
URL="https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar"
SHA="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"

if ! command -v java >/dev/null 2>&1; then
  echo "java is required (Temurin 21)" >&2
  exit 1
fi

mkdir -p "$(dirname "$JAR")"
if [ ! -f "$JAR" ]; then
  echo "downloading tla2tools.jar v1.7.4"
  curl -fsSL -o "$JAR.download" "$URL"
  mv "$JAR.download" "$JAR"
fi

actual="$(sha256sum "$JAR" | awk '{print $1}')"
if [ "$actual" != "$SHA" ]; then
  echo "tla2tools.jar sha256 mismatch" >&2
  echo "expected $SHA" >&2
  echo "actual   $actual" >&2
  exit 1
fi

run() {
  spec="$1"
  cfg="$2"
  dir="${3:-$ROOT/specs/tla}"
  meta="$(mktemp -d)"
  echo "TLC $spec -config $cfg"
  java -jar "$JAR" -workers 1 -deadlock -metadir "$meta" -config "$dir/$cfg" "$dir/$spec"
  rm -rf "$meta"
}

run EmetConsole.tla EmetConsole-phase1.cfg
run EmetConsole.tla EmetConsole.cfg
run EmetConsoleServers.tla EmetConsoleServers.cfg
run CondenseApproval.tla CondenseApproval.cfg "$ROOT/verification/condense-approval"
run SubkeySession.tla SubkeySession.cfg "$ROOT/verification/subkey-session"
run CloseGate.tla CloseGate.cfg "$ROOT/verification/close-gate"
run ErrorLogRead.tla ErrorLogRead.cfg "$ROOT/verification/error-log-read"
run LoadIdCheck.tla LoadIdCheck.cfg "$ROOT/verification/load-id-check"
run ClientTagApproval.tla ClientTagApproval.cfg "$ROOT/verification/client-tag-approval"
run SupersedeStatus.tla SupersedeStatus.cfg "$ROOT/verification/supersede-status"

# Known-bad mutant: own deny from Approved. A zero exit, or any other
# failure text, means WithdrawOnlyFromPending no longer catches that step.
expect_violation() {
  spec="$1"
  cfg="$2"
  dir="$3"
  expect="$4"
  meta="$(mktemp -d)"
  out="$(mktemp)"
  echo "TLC mutant $spec -config $cfg (must violate)"
  set +e
  java -jar "$JAR" -workers 1 -deadlock -metadir "$meta" -config "$dir/$cfg" "$dir/$spec" >"$out" 2>&1
  code=$?
  set -e
  cat "$out"
  rm -rf "$meta"
  if [ "$code" -eq 0 ]; then
    echo "TLC mutant $spec exited 0. Expected a violation." >&2
    rm -f "$out"
    exit 1
  fi
  if ! grep -F "$expect" "$out" >/dev/null; then
    echo "TLC mutant $spec did not report: $expect" >&2
    rm -f "$out"
    exit 1
  fi
  rm -f "$out"
}

expect_violation ClientTagApprovalWithdrawMutant.tla ClientTagApprovalWithdrawMutant.cfg "$ROOT/verification/client-tag-approval" "WithdrawOnlyFromPending is violated"
expect_violation SupersedeStatusLinkMutant.tla SupersedeStatusLinkMutant.cfg "$ROOT/verification/supersede-status" "LinkNeverChanges is violated"
echo "TLC: console configs, the condense model, the sub-key session model, the close-gate model, the error-log read model, the startup load_id model, the client tag approval model, and the record-status model finished with no violation. The withdraw mutant reported WithdrawOnlyFromPending is violated. The supersede mutant reported LinkNeverChanges is violated."
