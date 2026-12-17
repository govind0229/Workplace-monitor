#!/bin/bash
set -e

# Resolve paths relative to this script's location (apps/agent), not the caller's CWD
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$AGENT_DIR/../.." && pwd)"

# .version lives at repo root
if [ ! -f "$REPO_ROOT/.version" ]; then
  echo "Error: .version file not found at $REPO_ROOT/.version"
  exit 1
fi

VERSION=$(cat "$REPO_ROOT/.version" | tr -d '[:space:]')
echo "Bumping all files to version: $VERSION"

# 1. package.json files — root workspace + agent app
for pkg in "$REPO_ROOT/package.json" "$AGENT_DIR/package.json"; do
  if [ -f "$pkg" ]; then
    (cd "$(dirname "$pkg")" && npm --no-git-tag-version version "$VERSION" --allow-same-version > /dev/null 2>&1 || true)
    echo "✅ Updated ${pkg#$REPO_ROOT/}"
  fi
done

# 2. public/index.html
if [ -f "$AGENT_DIR/public/index.html" ]; then
  sed -i '' -E "s/(\?v=)[0-9\.]+/\1$VERSION/g" "$AGENT_DIR/public/index.html"
  sed -i '' -E "s/(<span class=\"version-badge\">v?)[0-9\.]+/\1$VERSION/g" "$AGENT_DIR/public/index.html"
  echo "✅ Updated public/index.html"
fi

# 3. pkg_installer/distribution.xml
if [ -f "$AGENT_DIR/pkg_installer/distribution.xml" ]; then
  # Target only line 2 onwards to avoid the XML declaration on line 1
  sed -i '' -E "2,$ s/(version=\")[0-9\.]+(\")/\1$VERSION\2/g" "$AGENT_DIR/pkg_installer/distribution.xml"
  echo "✅ Updated pkg_installer/distribution.xml"
fi

# 4. Info.plist
if [ -f "$AGENT_DIR/Info.plist" ]; then
  sed -i '' -E "/CFBundleShortVersionString/{n;s/<string>.*<\/string>/<string>$VERSION<\/string>/;}" "$AGENT_DIR/Info.plist"
  sed -i '' -E "/CFBundleVersion/{n;s/<string>.*<\/string>/<string>$VERSION<\/string>/;}" "$AGENT_DIR/Info.plist"
  echo "✅ Updated Info.plist"
fi

echo ""
echo "All files synced with .version ($VERSION)"
