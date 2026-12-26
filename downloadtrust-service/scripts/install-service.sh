#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077
mkdir -p data logs run
node_path=$(command -v node)
project_dir=$PWD
service_user=$(id -un)
service_group=$(id -gn)
unit_file="$project_dir/run/sigma-downloadtrust.service"
cat > "$unit_file" <<UNIT
[Unit]
Description=Sigma Node DownloadTrust Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$service_user
Group=$service_group
WorkingDirectory=$project_dir
Environment="PATH=$project_dir/tools:$(dirname "$node_path"):/usr/local/bin:/usr/bin:/bin"
ExecStart=$node_path --enable-source-maps $project_dir/dist/server.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=175
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
StandardOutput=append:$project_dir/logs/service.log
StandardError=append:$project_dir/logs/service.log

[Install]
WantedBy=multi-user.target
UNIT
sudo install -m 0644 "$unit_file" /etc/systemd/system/sigma-downloadtrust.service
sudo systemctl daemon-reload
sudo systemctl enable sigma-downloadtrust.service
