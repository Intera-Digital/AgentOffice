#!/usr/bin/env bash
set -eo pipefail
if [[ $# -ne 0 && ( $# -ne 2 || "$1" != "--flash" || -z "$2" ) ]]; then
  echo "Usage: npm run portal:flash -- /dev/cu.usbmodemXXXX" >&2
  exit 2
fi
flash_port="${2:-}"
set --
cd "$(dirname "$0")/../apps/portal"
node ../../scripts/portal-sprites.mjs
if ! command -v idf.py >/dev/null; then
  sdk="${IDF_PATH:-$HOME/esp/esp-idf-v5.5.5}"
  if [[ ! -f "$sdk/export.sh" ]]; then
    echo "Install ESP-IDF v5.5.5 and source export.sh (see apps/portal/README.md)." >&2
    exit 1
  fi
  if [[ -z "$IDF_PYTHON_ENV_PATH" && -d "$HOME/.espressif/python_env/idf5.5_py3.13_env" ]]; then
    export IDF_PYTHON_ENV_PATH="$HOME/.espressif/python_env/idf5.5_py3.13_env"
  fi
  source "$sdk/export.sh"
fi
if [[ ! -f main/settings.h ]]; then echo "// Use on-device setup" > main/settings.h; fi
# Existing IDF builds cache the old disabled value even after defaults change.
if [[ -f sdkconfig ]] && grep -q '^# CONFIG_LV_USE_QRCODE is not set' sdkconfig; then
  python -c 'from pathlib import Path; p=Path("sdkconfig"); p.write_text(p.read_text().replace("# CONFIG_LV_USE_QRCODE is not set","CONFIG_LV_USE_QRCODE=y"))'
fi
idf.py -DIDF_TARGET=esp32s3 build
idf.py merge-bin
python - <<'PYTHON'
import json
from pathlib import Path
build = Path("build")
image = (build / "merged-binary.bin").read_bytes()
parts = json.loads((build / "flasher_args.json").read_text())["flash_files"]
for address, filename in parts.items():
    offset = int(address, 0)
    data = (build / filename).read_bytes()
    if not data or image[offset:offset+len(data)] != data:
        raise SystemExit(f"Image verification failed for {filename} at {address}")
    print(f"Verified {filename} at {address}")
PYTHON
out=../../dist/portal
mkdir -p "$out"
image=agent-office-1.75C.bin
cp build/merged-binary.bin "$out/$image"
(cd "$out" && shasum -a 256 "$image" > "$image.sha256")
echo "Ready at dist/portal/$image (ESP32-S3-Touch-AMOLED-1.75C, offset 0x0)"
if [[ -n "$flash_port" ]]; then
  # IDF writes the three individual images, leaving the NVS partition alone.
  idf.py -p "$flash_port" flash
fi
