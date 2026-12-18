#!/usr/bin/env bash
set -eo pipefail
usage() {
  echo "Usage: npm run portal:{build,ports,verify} or npm run portal:{flash,monitor} -- PORT [--dry-run]" >&2
  exit 2
}
action="${1:---build}"
port="${2:-}"
dry_run=false
case "$action" in
  --build|--ports|--verify) [[ $# -le 1 ]] || usage ;;
  --flash|--monitor)
    [[ -n "$port" && "$port" != -* && "$port" != *[[:space:]]* ]] || usage
    if [[ $# == 3 && "$3" == --dry-run ]]; then dry_run=true
    elif [[ $# != 2 ]]; then usage
    fi ;;
  *) usage ;;
esac
set --
cd "$(dirname "$0")/../apps/portal"
out=../../dist/portal
image=agent-office-1.75C.bin
verify_image() {
  (cd "$out" && shasum -a 256 -c "$image.sha256")
}
if [[ "$action" == --verify ]]; then
  verify_image
  exit 0
fi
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
if [[ "$action" == --ports ]]; then
  python -m serial.tools.list_ports -v
  exit 0
fi

run_device() {
  if [[ "$dry_run" == true ]]; then
    printf 'Dry run. No serial connection opened. Command: idf.py -p %q %s\n' "$port" "$1"
  else
    idf.py -p "$port" "$1"
  fi
}
if [[ "$action" == --monitor ]]; then
  if [[ ! -f build/agent_office_portal.elf ]]; then
    echo "Run npm run portal:build first to generate the ELF for serial monitoring." >&2
    exit 1
  fi
  run_device monitor
  exit 0
fi

node ../../scripts/portal-sprites.mjs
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
manifest = json.loads((build / "flasher_args.json").read_text())
parts = manifest["flash_files"]
if (manifest["extra_esptool_args"]["chip"] != "esp32s3" or
        manifest["flash_settings"]["flash_size"] != "32MB" or
        set(parts) != {"0x0", "0x8000", "0x10000"}):
    raise SystemExit("Unexpected target or flash layout for the Waveshare 1.75C")

for address, filename in parts.items():
    offset = int(address, 0)
    data = (build / filename).read_bytes()
    if not data or image[offset:offset+len(data)] != data:
        raise SystemExit(f"Image verification failed for {filename} at {address}")
    print(f"Verified {filename} at {address}")
PYTHON
mkdir -p "$out"
cp build/merged-binary.bin "$out/$image"
(cd "$out" && shasum -a 256 "$image" > "$image.sha256")
verify_image
echo "Ready at dist/portal/$image (ESP32-S3-Touch-AMOLED-1.75C, offset 0x0)"
if [[ "$action" == --flash ]]; then
  # IDF writes the three individual images, leaving the NVS partition alone.
  run_device flash
fi
