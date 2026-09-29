# Suggested Commands

## Running servers locally
- Start Local client server:
  `node server.js`
- Start Central SaaS server:
  `node cloud/server.js`

## Swift compilation (macOS tracking)
- Compile macOS Swift tracking app:
  `swiftc mac_utility.swift -framework WebKit -o mac_utility`

## Packaging and installer scripts
- Build client app dmg installer:
  `./build_dmg.sh`
- Build client app signed pkg installer:
  `./build_pkg.sh`