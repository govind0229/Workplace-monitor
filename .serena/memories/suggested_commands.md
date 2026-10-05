# Suggested Commands

## Running servers locally
- Start local client (from `apps/agent/`):
  `node server.js`  or  `./start.sh`
- Start cloud SaaS server (from `apps/agent/`):
  `node cloud/server.js`

## Swift compilation (macOS tracking)
- Compile macOS Swift tracking app (from `apps/agent/`):
  `swiftc mac_utility.swift -framework WebKit -o mac_utility`

## Packaging and installer scripts (from `apps/agent/`)
- Build client app dmg installer:
  `./build_dmg.sh`
- Build client app signed pkg installer:
  `./build_pkg.sh`