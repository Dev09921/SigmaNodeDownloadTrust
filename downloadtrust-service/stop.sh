#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! systemctl cat sigma-downloadtrust.service >/dev/null 2>&1; then
    echo "Service is not installed."
    exit 0
fi
sudo systemctl stop sigma-downloadtrust.service
echo "Service stopped."
