#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
mkdir -p run logs data
if [[ ! -f .env ]]; then
    cp .env.example .env
    chmod 600 .env
fi
if [[ ! -d node_modules ]]; then npm ci --no-audit --no-fund; fi
npm run build
if ! systemctl cat sigma-downloadtrust.service >/dev/null 2>&1; then
    ./scripts/install-service.sh
fi
sudo systemctl start sigma-downloadtrust.service
port=$(node --input-type=module -e 'import "dotenv/config"; console.log(process.env.PORT || "8080")')
host=$(node --input-type=module -e 'import "dotenv/config"; console.log(process.env.HOST || "127.0.0.1")')
case "$host" in
  0.0.0.0|localhost) host=127.0.0.1 ;;
  ::|::1) host='[::1]' ;;
esac
for attempt in {1..40}; do
    if curl --silent --fail --max-time 1 "http://$host:$port/healthz" >/dev/null; then
        echo "Service started: http://$host:$port/healthz"
        exit 0
    fi
    sleep 0.25
done
echo "Health check failed. See logs/service.log for details." >&2
sudo systemctl status sigma-downloadtrust.service --no-pager >&2 || true
exit 1
