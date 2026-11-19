#!/bin/bash

# Ensure script runs in its directory
cd "$(dirname "$0")"

# Kill existing processes
pkill -f "node server.js" || true
pkill -f "mac_utility" || true
pkill -f "WorkingHours" || true

echo "Building mac_utility for development..."
SWIFT_OUTPUT=$(swiftc mac_utility.swift -o mac_utility \
  -framework AppKit -framework WebKit \
  -framework CoreGraphics -framework CoreLocation \
  -framework UserNotifications -framework AVFoundation \
  -framework IOKit \
  -target arm64-apple-macosx15.0 2>&1)
SWIFT_STATUS=$?

if [ $SWIFT_STATUS -ne 0 ]; then
  echo "$SWIFT_OUTPUT"
  echo "ERROR: Swift compilation failed. Check the errors above."
  exit 1
elif [ -n "$SWIFT_OUTPUT" ]; then
  FILTERED_OUTPUT=$(echo "$SWIFT_OUTPUT" | grep -v "warning:" || true)
  if [ -n "$FILTERED_OUTPUT" ]; then
    echo "$FILTERED_OUTPUT"
  fi
fi

# Build a minimal .app bundle so macOS grants Location permissions
DEV_APP="dev_build/WorkingHours.app"
rm -rf dev_build
mkdir -p "$DEV_APP/Contents/MacOS"
mkdir -p "$DEV_APP/Contents/Resources"

# Copy Info.plist (contains NSLocationUsageDescription keys)
cp Info.plist "$DEV_APP/Contents/"

# Copy the binary directly into the bundle
cp mac_utility "$DEV_APP/Contents/MacOS/"

# CRITICAL: Link local project files into the bundle so mac_utility serves them
# This ensures local changes are used during development
mkdir -p "$DEV_APP/Contents/Resources/app"
ln -s "$PWD/public" "$DEV_APP/Contents/Resources/app/public"
ln -s "$PWD/server.js" "$DEV_APP/Contents/Resources/app/server.js"
ln -s "$PWD/db.js" "$DEV_APP/Contents/Resources/app/db.js"
ln -s "$PWD/package.json" "$DEV_APP/Contents/Resources/app/package.json"
ln -s "$PWD/node_modules" "$DEV_APP/Contents/Resources/app/node_modules"
ln -s "$PWD/node" "$DEV_APP/Contents/Resources/app/node"
[ -d "$PWD/controllers" ] && ln -s "$PWD/controllers" "$DEV_APP/Contents/Resources/app/controllers"
[ -d "$PWD/routes" ] && ln -s "$PWD/routes" "$DEV_APP/Contents/Resources/app/routes"
[ -d "$PWD/services" ] && ln -s "$PWD/services" "$DEV_APP/Contents/Resources/app/services"

# The Info.plist now correctly points to mac_utility as the executable
# So we don't need the launcher.sh script anymore.

# Ad-hoc sign the dev bundle
codesign --force --deep --sign - "$DEV_APP" 2>/dev/null

echo "Starting macOS Event Monitor ($DEV_APP)..."
open "$DEV_APP"

echo "Both processes started. Check logs above if needed."

wait
