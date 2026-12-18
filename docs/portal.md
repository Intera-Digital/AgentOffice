# Agent Office Portal

The Portal runs on the 32 MB Waveshare ESP32-S3-Touch-AMOLED-1.75C, using native ESP-IDF 5.5.5 and LVGL 9.5 firmware. Check the model printed on the board before flashing. Other 466 × 466 boards may have different wiring and flash sizes.

![Ada in all six agent states in the desktop simulator](screenshots/portal-states.png)

For Portal-specific source documentation, board wiring notes and firmware details, see [apps/portal/README.md](../apps/portal/README.md).

## Quick commands

Run these from the repository root after `npm ci`.

| Command | Purpose |
| --- | --- |
| `npm run portal:sim` or `npm run portal:emulator` | Launch the six-agent desktop demo |
| `npm run portal:setup` | Preview pairing. Press Space twice to simulate joining and saving |
| `npm run portal:test` | Check labels, swipe navigation, URL parsing and setup screen switching |
| `npm run portal:states` | Export the six-state comparison to `dist/portal/states.bmp` |
| `npm run portal:build` | Compile and verify a single flashable image |
| `npm run portal:verify` | Check the packaged image against its SHA-256 file |
| `npm run portal:ports` | List serial ports without writing to the device |
| `npm run portal:monitor -- PORT` | Read logs using the existing local build |
| `npm run portal:flash -- /dev/cu.usbmodemXXXX` | Build and write the individual firmware images to the specified 1.75C, preserving the current NVS partition |

## Shared workstation artwork

Run `npm ci` at the repository root before the first build. Both launch scripts run `scripts/portal-sprites.mjs` to render the web client's seated, typing and napping sprites, chair, desk and accessories into a palette-indexed C++ header. Identical rows are stored once. The device applies the agent's full eight-colour palette at runtime. Regenerate by rerunning either script after editing the web artwork.

## Desktop simulator

Run `npm run portal:sim` to preview it on a desktop, or `npm run portal:setup` to try phone pairing with simulated credentials. On macOS install CMake and SDL2 with `brew install cmake sdl2` if needed. The simulator reuses the firmware’s LVGL component when present, otherwise CMake fetches LVGL v9.5.0. No ESP-IDF installation, credentials or device required.

Drag left or right to change agents. Drag down for Settings and up to go back. The arrow keys perform the same gestures. Reset in the simulator opens a mock network screen and leaves your device untouched. Press Space to simulate joining the network, then Space again to simulate submitting the phone form. The preview shows Connecting and Done before returning to the roster. Space advances sample states. Press W for Wi-Fi loss, O for an unreachable office or P for denied access. Press the same key again to restore the roster. Escape closes the window. Run `npm run portal:sim -- --test` for a headless swipe check or `npm run portal:sim -- --snapshot /tmp/portal.bmp` to capture a frame. Use `npm run portal:sim -- --states /tmp/states.bmp` to compare all six states.

This runs the same C++ screen, animation and gesture handlers with demo data and an SDL2 display. It does not execute the ESP32 binary or simulate Wi-Fi, board memory limits, touchscreen calibration or AMOLED timing.

## Build and flash from source

Use this path for first installation and routine updates on the **32 MB Waveshare ESP32-S3-Touch-AMOLED-1.75C**. Check the model printed on the board. The script verifies the build target and flash layout but cannot identify the physical display. Flashing replaces the current application, so back up any firmware or data you need first.

For hardware, run `npm run portal:build` to package firmware without touching USB, then `npm run portal:ports` to identify the board. Use `npm run portal:flash -- PORT` with the actual serial port for updates that preserve pairing.

### 1. Prepare the toolchain

Use Bash on macOS or Linux, Node.js 23.6 or later, npm, Git, CMake, Python and `shasum`. Install the [ESP-IDF prerequisites](https://docs.espressif.com/projects/esp-idf/en/v5.5.5/esp32s3/get-started/) for your OS. SDL2 is only needed for the desktop simulator.

Run these commands from the repository root. Skip the clone and install if you already have ESP-IDF 5.5.5 with ESP32-S3 support.

```sh
npm ci
git clone --recursive --branch v5.5.5 --depth 1 https://github.com/espressif/esp-idf.git ~/esp/esp-idf-v5.5.5
~/esp/esp-idf-v5.5.5/install.sh esp32s3
```

The scripts use an active `idf.py` first, then `$IDF_PATH`, then `~/esp/esp-idf-v5.5.5`. For another SDK location, run `. /path/to/esp-idf/export.sh` in the current shell before using the commands below.

### 2. Build without a device

```sh
npm run portal:build
npm run portal:verify
```

The first build downloads the locked components. The build regenerates sprites, compiles the firmware, merges the bootloader, partition table and application, and compares each part with the ESP-IDF flash manifest. It writes `dist/portal/agent-office-1.75C.bin` and `agent-office-1.75C.bin.sha256`. The separate verify command checks the existing package without recompiling or accessing USB.

Pair from a phone after flashing. No credentials are needed to build. **Before sharing an image**, check that `apps/portal/main/settings.h` contains no private values. Legacy credentials in that file are embedded in the binary.

### 3. Identify the USB port

Run `npm run portal:ports` before and after connecting the board with a USB data cable. Use the new port, typically `/dev/cu.usbmodem…` on macOS or `/dev/ttyACM0` on Linux. Close any other serial monitor using it. Replace the example below with the exact path you found.

```sh
PORT=/dev/cu.usbmodemXXXX
npm run portal:flash -- "$PORT" --dry-run
```

The dry run builds and verifies the package and prints the command it would run. It does not open the port or check for a connected device.

### 4. Flash and inspect startup

```sh
npm run portal:flash -- "$PORT"
npm run portal:monitor -- "$PORT"
```

The flash command rebuilds and writes the three individual images at `0x0`, `0x8000` and `0x10000`. With the current partition layout this leaves the Portal's saved settings in NVS intact. A successful build alone does not mean the write succeeded. Wait for ESP-IDF to finish verifying the write and resetting the board.

The monitor uses the local build's ELF file to decode logs. Exit with **Ctrl+]**. On a new device expect **Step 1 of 3**. An already paired Portal reconnects to the office. If the board reappears under a different port, run `npm run portal:ports` again before monitoring.

### Troubleshooting

- **No new port** — Try a known data cable and a direct USB connection. On Linux check serial device permissions.
- **Failed to connect or port busy** — Close the monitor, follow the [Waveshare download-mode instructions](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75C), list the ports again and retry the flash.
- **Wrong SDK or Python environment** — Activate the ESP-IDF 5.5.5 environment in a fresh shell and check `idf.py --version`.
- **Checksum failure** — Stop before flashing. Rebuild locally or obtain a matching binary and checksum from the trusted source.
- **Empty desk after boot** — Follow the on-screen error and use **Edit connection** to correct the Wi-Fi or office settings. Reflashing is unnecessary.

## Connect from a phone

1. Run the office server on an address the display can reach. Use the server port (normally 4300), not the desktop client port. Set a viewer password in office.yaml.
2. On **Step 1**, open Wi-Fi settings on your phone. Join the displayed Portal network using the random 12-digit password, including any leading zeros. Stay connected even if the phone reports no internet. The demo QR in the simulator cannot pair a device.
3. The display advances to **Step 2** when the phone gets an IP address. Tap Next if needed. Scan the QR code or visit `http://192.168.4.1/` on the phone. Tap the QR screen to go back.
4. Enter the 2.4 GHz Wi-Fi name and password, office URL such as `https://office.example.com` or `http://192.168.1.50:4300`, and the viewer password. The device adds `/api/v1/portal`. Use a hostname or IPv4 address reachable from Wi-Fi. Prefer HTTPS with a trusted certificate. Plain HTTP exposes the viewer password and office data to network observers.
5. Save and restart. **Step 3** shows Connecting while the device joins Wi-Fi and requests the roster. **Done!** appears for two seconds after a successful response, then the agent view opens. If the password is rejected or the connection takes too long, tap Edit connection to retry setup.

## Settings

Swipe down from an agent, empty roster or offline screen. Swipe up or tap Back to return.

- **Factory Reset → Reset Portal** clears the saved Wi-Fi and office credentials, then restarts at Step 1. Cancel returns to Settings. Reset only affects the Portal. It does not modify the office server or securely wipe flash. It suppresses any compiled-in fallback credentials but cannot remove them from the firmware.

A first-time device stays in setup until configured. The local HTTP form is available only on the dedicated setup network. Credentials persist in device NVS, unencrypted by default. Protect physical access. Existing private `main/settings.h` values remain a fallback for unconfigured devices and are compiled into any build using them. Leave that file empty for distributable builds.

The firmware polls `GET /api/v1/portal` using the viewer bearer password every three seconds. The endpoint returns the first 128 active roster entries, excluding visitors, management and departing agents. Swiping and animation run locally. A failed refresh clears the roster and shows an empty desk with the reason and an Edit connection button. A 12-second timeout also clears a stale roster if polling stalls. Wi-Fi reconnects automatically. Denied or rate-limited requests back off for a minute. A valid response restores the selected agent when available. A successful empty roster shows No agents. The server sends each agent’s level so their desk, monitors, chair and accessories match the web office. Seasonal decorations are omitted. The built-in Latin font does not cover every Unicode glyph.

## Flash a transferred image without the project

For a separate flashing machine, transfer `dist/portal/agent-office-1.75C.bin` and its adjacent SHA-256 file together. For routine updates from a checkout, prefer [flashing from source](#build-and-flash-from-source) to retain pairing.

**Writing the merged image at 0x0 replaces the bootloader, partition table, stored settings in the covered region and existing application.** Back up anything needed first. Activate ESP-IDF 5.5.5 and open the directory containing the two transferred files. Substitute the actual serial port below.

```sh
shasum -a 256 -c agent-office-1.75C.bin.sha256 &&
  python -m esptool --chip esp32s3 --port /dev/cu.usbmodemXXXX write_flash 0x0 agent-office-1.75C.bin
```

After reset, check the display, swipe in both directions including wraparound, then test live changes, sleep, Wi-Fi loss and reconnection. See the [Waveshare board guide](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75C) for USB download mode.
