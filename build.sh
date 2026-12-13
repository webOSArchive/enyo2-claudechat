#!/bin/bash
# Build script for Claude Chat for webOS
# Usage: ./build.sh webos [install] | clean

mydir=$(cd "$(dirname "$0")" && pwd)
appdir="$mydir/enyo-app"
deploydir="$appdir/deploy"
bindir="$mydir/bin"

# ── Helpers ────────────────────────────────────────────────────────────────

die() { echo "ERROR: $1"; exit 1; }

# ── Clean ──────────────────────────────────────────────────────────────────

if [ "$1" = "clean" ]; then
    echo "Cleaning build artifacts..."
    rm -rf "$deploydir" "$appdir/build" "$bindir"/*.ipk
    echo "Done."
    exit 0
fi

# ── Usage guard ────────────────────────────────────────────────────────────

if [ "$1" != "webos" ] && [ "$1" != "luneos" ]; then
    echo "Usage:"
    echo "  $0 webos           Build the webOS .ipk"
    echo "  $0 webos install   Build and install to a connected device"
    echo "  $0 clean           Remove all build artifacts"
    exit 1
fi

# ── Pre-flight checks ──────────────────────────────────────────────────────

command -v node        >/dev/null 2>&1 || die "node not found in PATH"
command -v palm-package >/dev/null 2>&1 || die "palm-package not found — is the webOS SDK in your PATH?"

[ -f "$appdir/icon.png" ] || die "icon.png not found in $appdir — add one before building"

# ── Enyo ───────────────────────────────────────────────────────────────────

# Enyo, Onyx and Layout are submodules of webOSArchive's forks (branch
# 2.5-webosarchive, set in .gitmodules), shared by all the Enyo 2 apps. Every
# build moves them to that branch's head, so a framework fix reaches this app at
# its next build; commit the moved pointers with the build. Fix the framework in
# the fork, never here. ENYO_PIN=1 builds exactly what is pinned (e.g. to rebuild
# an old release).
update_enyo() {
    local sm before after
    for sm in enyo-app/enyo enyo-app/lib/onyx enyo-app/lib/layout; do
        # Check out only a submodule that isn't there yet (a fresh clone). A plain
        # "submodule update" would put every one back on the commit this repo
        # records, undoing an uncommitted move or a commit checked out on purpose.
        if [ ! -e "$mydir/$sm/.git" ]; then
            git -C "$mydir" submodule update --init --quiet "$sm" || {
                echo "Error: could not check out $sm" >&2
                exit 1
            }
        fi
        if [ -n "$(git -C "$mydir/$sm" status --porcelain)" ]; then
            echo "WARNING: $sm has local changes; leaving it where it is"
            continue
        fi
        before=$(git -C "$mydir/$sm" rev-parse --short HEAD)
        if [ "${ENYO_PIN:-0}" = "1" ]; then
            git -C "$mydir" submodule update --quiet "$sm"
            after=$(git -C "$mydir/$sm" rev-parse --short HEAD)
            [ "$before" != "$after" ] && echo "Enyo: $sm back to its pinned $after (ENYO_PIN=1)"
            continue
        fi
        if ! git -C "$mydir" submodule update --remote --quiet "$sm" 2>/dev/null; then
            echo "WARNING: could not update $sm (offline?); building $before"
            continue
        fi
        after=$(git -C "$mydir/$sm" rev-parse --short HEAD)
        if [ "$before" != "$after" ]; then
            echo "Enyo: $sm moved $before -> $after:"
            git -C "$mydir/$sm" log --oneline "$before..$after" | sed 's/^/    /'
        fi
    done
}
update_enyo

# ── Build ──────────────────────────────────────────────────────────────────

echo "Building Claude Chat for webOS..."

# Swap in the webOS Cordova shim (restores the www stub on exit)
cp -f "$mydir/cordova-webos.js" "$appdir/cordova.js"
trap 'cp -f "$mydir/cordova-www.js" "$appdir/cordova.js"' EXIT

# Clean previous deploy output
rm -rf "$deploydir" "$appdir/build"
mkdir -p "$bindir"

# Run Enyo minifier → produces $deploydir/build/{enyo,app}.{js,css}
echo "Minifying..."
(cd "$appdir" && node enyo/tools/deploy.js -s . -o "$deploydir") \
    || echo "  (minifier warnings are non-fatal, continuing)"

[ -d "$deploydir/build" ] || die "Minifier produced no output — check node/enyo setup"

# Copy files the minifier doesn't handle
cp -f "$appdir/appinfo.json" "$deploydir/"
cp -f "$appdir/icon.png"     "$deploydir/"
cp -f "$appdir/cordova.js"   "$deploydir/"

# index.html is copied by the minifier via deploy.json assets;
# verify it landed (it should load build/ bundles, not the source tree)
[ -f "$deploydir/index.html" ] \
    || { cp -f "$appdir/index.html" "$deploydir/"; echo "  (copied index.html manually)"; }

# ── Package ────────────────────────────────────────────────────────────────

echo "Packaging..."
palm-package "$deploydir" -o "$bindir" || die "palm-package failed"

# Derive the exact package filename from appinfo.json (id + version) so we
# never grab a stale build of a different version left behind in bin/.
# (A plain `ls | head -1` sorts alphabetically, so an old 1.0.0 beats 1.1.0.)
appid=$(node -e 'process.stdout.write(String(require(process.argv[1]).id || ""))' "$appdir/appinfo.json" 2>/dev/null)
appver=$(node -e 'process.stdout.write(String(require(process.argv[1]).version || ""))' "$appdir/appinfo.json" 2>/dev/null)
if [ -n "$appid" ] && [ -n "$appver" ] && [ -f "$bindir/${appid}_${appver}_all.ipk" ]; then
    ipk="$bindir/${appid}_${appver}_all.ipk"
else
    # Fallback: newest .ipk by modification time (never alphabetical)
    ipk=$(ls -t "$bindir"/*.ipk 2>/dev/null | head -1)
fi
[ -n "$ipk" ] || die "palm-package succeeded but no .ipk found in $bindir"

echo ""
echo "Package ready: $ipk"
echo "Size: $(du -sh "$ipk" | cut -f1)"

# ── Optional install ───────────────────────────────────────────────────────

if [ "$2" = "install" ]; then
    command -v palm-install >/dev/null 2>&1 || die "palm-install not found"
    echo ""
    echo "Installing to device (make sure it's connected over USB or WiFi)..."
    palm-install "$ipk" || die "palm-install failed"
    echo "Launching..."
    palm-launch org.webosarchive.claudechat
fi

echo ""
echo "To install manually:"
echo "  palm-install \"$ipk\""
echo "  palm-launch org.webosarchive.claudechat"
