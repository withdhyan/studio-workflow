#!/usr/bin/env bash
# ios.sh - capture iOS cells on a PRIVATE simulator clone, never on a shared one (plan H1).
# Extracted from K's scripts/parity/capture-app.sh and scripts/gate.sh (clone, erase, trap, disk floor, sim cap).
#
#   capture/ios.sh --profile .cd/profile.json --project <dir> --sim <shared sim name> --app <App.app>
#        (--state cadence.empty[,chat.default...] | --all [--screens cadence,chat])
#        [--run <id>] [--evidence-dir <dir>] [--lane <name>] [--wait 6] [--frames N --every ms]
#        [--landscape | --rotate deg] [--dry-run]
#
# What it does: simctl clone of the shared sim, erase, boot, run the profile's pre-launch hook on the clone
# (K: scripts/sim-live.sh <clone udid>), install, launch each cell with its invented launch set, screenshot,
# write the manifest, and delete the clone in a trap (shutdown, delete, "Deleting-" leftovers).
# It REFUSES, with exit 1: --on (running directly on a simulator); a --sim the profile does not list as shared;
# launch args that are not one of the profile's invented sets (--args); a profile that declares ios.backend with
# no pre_launch_hook; the booted-simulator cap (default 3, polled for CD_SIM_CAP_WAIT seconds, default 600);
# less than CD_DISK_FLOOR_GB (default 30) free; a profile with ios.backend and no ios.offline_args; a clone that
# will not erase. ios.offline_args (K: -cskBaseURL http://127.0.0.1:9) is appended to every launch, and every
# SIMCTL_CHILD_* variable is unset so nothing leaks into the app. --settle S (default 15) waits after boot so
# first-boot system banners are gone before the launch. Tests put a stub xcrun first on PATH.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB() { node "$HERE/lib.mjs" "$@"; }
MANIFEST() { node "$HERE/manifest.mjs" "$@"; }
refuse() { echo "REFUSED: $*" >&2; exit 1; }
usage() { sed -n '2,24p' "$0" >&2; exit 2; }

PROFILE="" PROJECT="." SIM="" APP="" STATES="" ALL=0 SCREENS="" RUN="" EVD="" LANE="cd" WAIT=6 FRAMES=0 EVERY=100
ROT="0" LAND=0 DRY=0 RAW_ARGS="" ON="" SETTLE=15
while [ $# -gt 0 ]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2;;
    --project) PROJECT="$2"; shift 2;;
    --sim) SIM="$2"; shift 2;;
    --app) APP="$2"; shift 2;;
    --state) STATES="$2"; shift 2;;
    --all) ALL=1; shift;;
    --screens) SCREENS="$2"; shift 2;;
    --args) RAW_ARGS="$2"; shift 2;;
    --on) ON="$2"; shift 2;;
    --no-clone) ON="yes"; shift;;
    --run) RUN="$2"; shift 2;;
    --evidence-dir) EVD="$2"; shift 2;;
    --lane) LANE="$2"; shift 2;;
    --wait) WAIT="$2"; shift 2;;
    --frames) FRAMES="$2"; shift 2;;
    --every) EVERY="$2"; shift 2;;
    --landscape) LAND=1; shift;;
    --rotate) ROT="$2"; shift 2;;
    --settle) SETTLE="$2"; shift 2;;
    --dry-run) DRY=1; shift;;
    -h|--help) usage;;
    *) echo "ios: unknown argument $1" >&2; usage;;
  esac
done

[ -z "$ON" ] || refuse "ios.sh never runs directly on a simulator ('$ON'); pass --sim <shared name> and it captures on a private clone"
[ -n "$PROFILE" ] && [ -n "$SIM" ] || usage
case "$LANE" in *[!A-Za-z0-9._-]*) refuse "lane name '$LANE' must match [A-Za-z0-9._-]+";; esac
PROJECT="$(cd "$PROJECT" && pwd)"

# ---- the profile's rules ----
SHARED="$(LIB ios-get "$PROFILE" shared)"
HOOK="$(LIB ios-get "$PROFILE" hook)"
BACKEND="$(LIB ios-get "$PROFILE" backend)"
CAP="$(LIB ios-get "$PROFILE" cap)"; CAP="${CAP:-3}"
BID="$(LIB ios-get "$PROFILE" bundle_id)"
OFFLINE=()
while IFS= read -r a; do [ -z "$a" ] || OFFLINE+=("$a"); done < <(LIB ios-get "$PROFILE" offline_args)
[ -n "$APP" ] || APP="$(LIB ios-get "$PROFILE" app_path)"

# the --sim must be one of the profile's shared simulators (a name, or the name behind a UDID)
printf '%s\n' "$SHARED" | grep -qxF -- "$SIM" || refuse "'$SIM' is not one of the profile's shared simulators (${SHARED//$'\n'/, }); cd only clones those"
[ -z "$BACKEND" ] || [ -n "$HOOK" ] || refuse "the profile declares a backend ($BACKEND) but no pre_launch_hook; a clone could replay queued acts against it"
[ -z "$BACKEND" ] || [ ${#OFFLINE[@]} -gt 0 ] || refuse "the profile declares a backend ($BACKEND) but no offline_args; an app that can reach it could replay queued acts there"
HOOK_ABS=""
if [ -n "$HOOK" ]; then
  case "$HOOK" in /*) HOOK_ABS="$HOOK";; *) HOOK_ABS="$PROJECT/$HOOK";; esac
  [ -x "$HOOK_ABS" ] || refuse "pre_launch_hook '$HOOK' is not an executable file in $PROJECT"
fi

# nothing in this shell's environment may reach the app through simctl's SIMCTL_CHILD_ prefix
while IFS= read -r v; do unset "$v"; done < <(compgen -e | grep '^SIMCTL_CHILD_' || true)

# ---- which cells, and their launch args: only the profile's invented sets ----
CELLS=()   # lines: key|screen|state  or  skip|screen|state|reason  or  fail|...
if [ -n "$RAW_ARGS" ]; then
  FOUND=""
  while IFS= read -r line; do
    key="$(printf '%s' "$line" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log(c.key||"")})')"
    [ -n "$key" ] || continue
    joined="$(LIB ios-args "$PROFILE" "$key" 2>/dev/null | tr '\n' ' ' | sed 's/ $//')"
    [ "$joined" = "$RAW_ARGS" ] && FOUND="$key"
  done < <(LIB ios-cells "$PROFILE")
  [ -n "$FOUND" ] || refuse "launch arguments '$RAW_ARGS' are not one of the profile's invented-data sets"
  STATES="${STATES:+$STATES,}$FOUND"
fi
if [ -n "$STATES" ]; then
  IFS=',' read -r -a KEYS <<< "$STATES"
  for k in "${KEYS[@]}"; do
    LIB ios-args "$PROFILE" "$k" >/dev/null || refuse "'$k' is not one of the profile's invented launch sets"
    CELLS+=("$k|${k%%.*}|${k#*.}")
  done
elif [ "$ALL" = 1 ]; then
  while IFS= read -r line; do
    IFS='|' read -r kind screen state key reason < <(printf '%s' "$line" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log([c.skip?"skip":"cell",c.screen,c.state,c.key||"",c.reason||""].join("|"))})')
    if [ "$kind" = skip ]; then CELLS+=("skip|$screen|$state|$reason")
    elif LIB ios-args "$PROFILE" "$key" >/dev/null 2>&1; then CELLS+=("$key|$screen|$state")
    else CELLS+=("fail|$screen|$state|no invented launch set for $key"); fi
  done < <(LIB ios-cells "$PROFILE" "$SCREENS")
else
  usage
fi
[ ${#CELLS[@]} -gt 0 ] || refuse "no cells to capture"

# ---- host limits (lanes.md): disk floor, then the booted-simulator cap ----
DISK_PATH="${CD_DISK_PATH:-/System/Volumes/Data}"
FREE_GB=$(df -k "$DISK_PATH" | awk 'NR==2 { printf "%d", $4 / 1024 / 1024 }')
[ "$FREE_GB" -ge "${CD_DISK_FLOOR_GB:-30}" ] || refuse "${FREE_GB}GB free on $DISK_PATH is under the ${CD_DISK_FLOOR_GB:-30}GB floor"
booted() { xcrun simctl list devices booted 2>/dev/null | grep -c "Booted" || true; }
waited=0; maxwait="${CD_SIM_CAP_WAIT:-600}"
while [ "$(booted)" -ge "$CAP" ]; do
  # the clone would be one more booted simulator, so the cap holds only while fewer than $CAP are booted
  [ "$waited" -lt "$maxwait" ] || refuse "$(booted) simulators are booted and the cap is $CAP (waited ${waited}s); a private clone would go over it"
  sleep 5; waited=$((waited + 5))
done

BASE="$(xcrun simctl list devices | grep -E "^[[:space:]]+${SIM//./\\.} \(" | head -1 | grep -oE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}' || true)"
[ -n "$BASE" ] || refuse "no simulator named '$SIM' (xcrun simctl list devices)"
[ -d "$APP" ] || refuse "no app at '${APP:-<unset>}' (pass --app or set ios.app_path)"
[ -n "$BID" ] || BID="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")"

[ -n "$RUN" ] || RUN="$(node -e 'import("'"$HERE"'/lib.mjs").then(m=>console.log(m.newRunId()))')"
[ -n "$EVD" ] || EVD="$(LIB evidence-dir "$PROFILE" "$PROJECT")"
RUN_DIR="$EVD/$RUN"; OUT="$RUN_DIR/ios"

if [ "$DRY" = 1 ]; then
  echo "DRY RUN: would clone '$SIM' ($BASE) as cd-$LANE-$RUN, erase, boot, run hook '${HOOK:-none}', install $APP ($BID)"
  printf 'DRY RUN: cell %s\n' "${CELLS[@]}"
  echo "DRY RUN: evidence $RUN_DIR; nothing cloned, booted or run"
  exit 0
fi

# ---- the private clone, deleted in a trap ----
# The clone is named BEFORE it is made, so a kill during a slow clone can still find and delete it by name.
CLONE="" NAME="cd-$LANE-$RUN-$$"
find_by_name() { xcrun simctl list devices 2>/dev/null | grep -F -- "$1 (" | head -1 | grep -oE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}' || true; }
delete_clone() {
  xcrun simctl shutdown "$1" >/dev/null 2>&1 || true
  xcrun simctl delete "$1" >/dev/null 2>&1 || true
  d="$HOME/Library/Developer/CoreSimulator/Devices"
  [ -d "$d" ] && find "$d" -maxdepth 1 -iname "Deleting-$1*" -exec rm -rf {} + 2>/dev/null || true
  echo "ios: deleted clone $1" >&2
}
cleanup() {
  [ -n "$CLONE" ] || CLONE="$(find_by_name "$NAME")"
  [ -z "$CLONE" ] || delete_clone "$CLONE"
}
trap cleanup EXIT
trap 'exit 143' TERM INT HUP

# sweep clones that an earlier run left behind: cd-<lane>-<run>-<pid> whose pid is dead
while IFS= read -r line; do
  n="$(printf '%s' "$line" | sed -E 's/^[[:space:]]+(cd-.*-[0-9]+) \(.*/\1/')"
  u="$(printf '%s' "$line" | grep -oE '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}' | head -1)"
  pid="${n##*-}"
  [ -n "$u" ] && [ "$n" != "$NAME" ] && ! kill -0 "$pid" 2>/dev/null && delete_clone "$u"
done < <(xcrun simctl list devices 2>/dev/null | grep -E '^[[:space:]]+cd-.*-[0-9]+ \(' || true)

mkdir -p "$OUT"
MANIFEST init "$RUN_DIR" --project "$(basename "$PROJECT")" --run "$RUN"
MANIFEST add-tool "$RUN_DIR" xcode "$(xcodebuild -version 2>/dev/null | head -1 || echo unknown)"

CLONE="$(xcrun simctl clone "$BASE" "$NAME")"
[ -n "$CLONE" ] || refuse "simctl clone returned no udid"
# an erase that fails leaves the clone's copied app state (queued acts) in place: refuse, the trap deletes the clone
xcrun simctl erase "$CLONE" >/dev/null 2>&1 || refuse "could not erase the clone $CLONE; its copied state could replay queued acts"
xcrun simctl boot "$CLONE"
# a first boot of an erased clone can take minutes; cap it, then let install fail loudly if it is not up
perl -e 'alarm shift; exec @ARGV' "${CD_BOOT_TIMEOUT:-300}" xcrun simctl bootstatus "$CLONE" -b >/dev/null 2>&1 || true
[ -z "$HOOK_ABS" ] || "$HOOK_ABS" "$CLONE"   # K: scripts/sim-live.sh <clone udid>; clears queued acts before any launch
xcrun simctl install "$CLONE" "$APP"
sleep "$SETTLE"   # let first-boot system banners expire before the app is launched
xcrun simctl status_bar "$CLONE" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularMode notSupported >/dev/null 2>&1 || true

rotate() {  # only when asked; Pillow is needed for this alone
  if [ "$ROT" != "0" ] || [ "$LAND" = 1 ]; then
    python3 -I - "$ROT" "$LAND" "$@" <<'PY'
import sys
from PIL import Image
rot0, land = sys.argv[1], sys.argv[2] == "1"
for p in sys.argv[3:]:
    im = Image.open(p)
    rot = ("90" if (land and im.height > im.width) else "0") if rot0 == "0" else rot0
    if rot != "0":
        im.rotate(int(rot), expand=True).save(p)
PY
  fi
}

FAILS=0
for c in "${CELLS[@]}"; do
  IFS='|' read -r key screen state reason <<< "$c"
  id="${screen}--${SIM}--${state}"
  case "$key" in
    skip) MANIFEST add-cell "$RUN_DIR" --id "$id" --surface ios --screen "$screen" --device "$SIM" --state "$state" --status skipped --reason "$reason" >/dev/null; continue;;
    fail) MANIFEST add-cell "$RUN_DIR" --id "$id" --surface ios --screen "$screen" --device "$SIM" --state "$state" --status failed --reason "$reason" >/dev/null; FAILS=$((FAILS + 1)); continue;;
  esac
  ARGS=()
  while IFS= read -r a; do ARGS+=("$a"); done < <(LIB ios-args "$PROFILE" "$key")
  png="$OUT/$id.png"
  xcrun simctl terminate "$CLONE" "$BID" >/dev/null 2>&1 || true
  xcrun simctl launch "$CLONE" "$BID" "${ARGS[@]}" ${OFFLINE[@]+"${OFFLINE[@]}"} >/dev/null
  if [ "$FRAMES" -gt 0 ]; then
    mkdir -p "$OUT/$id-frames"
    for ((i = 0; i < FRAMES; i++)); do
      xcrun simctl io "$CLONE" screenshot "$(printf '%s/%s-frames/f%03d.png' "$OUT" "$id" "$i")" >/dev/null 2>&1
      sleep "$(python3 -c "print($EVERY/1000)")"
    done
  fi
  sleep "$WAIT"
  if xcrun simctl io "$CLONE" screenshot "$png" >/dev/null 2>&1; then
    rotate "$png"
    MANIFEST add-cell "$RUN_DIR" --id "$id" --surface ios --screen "$screen" --device "$SIM" --state "$state" --status captured --file "$png" >/dev/null
    echo "ios: captured $id" >&2
  else
    MANIFEST add-cell "$RUN_DIR" --id "$id" --surface ios --screen "$screen" --device "$SIM" --state "$state" --status failed --reason "simctl screenshot failed" >/dev/null
    FAILS=$((FAILS + 1))
  fi
done
echo "{\"run\":\"$RUN\",\"run_dir\":\"$RUN_DIR\",\"manifest\":\"$RUN_DIR/manifest.json\",\"cells\":${#CELLS[@]},\"failed\":$FAILS}"
[ "$FAILS" -eq 0 ]
