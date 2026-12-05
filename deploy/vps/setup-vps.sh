#!/usr/bin/env bash
set -euo pipefail

DEPLOY_PATH="${DEPLOY_PATH:-/opt/partytube}"

echo "==> Checking Docker installation..."
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine & Compose plugin..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
else
  echo "==> Docker already installed: $(docker --version)"
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: 'docker compose' plugin is not available. Please install docker-compose-plugin."
  exit 1
fi

echo "==> Creating deploy directory: $DEPLOY_PATH"
mkdir -p "$DEPLOY_PATH"

if command -v ufw >/dev/null 2>&1; then
  if ufw status | grep -q "Status: active"; then
    echo "==> Opening ports 22, 80, 443 in UFW..."
    ufw allow 22/tcp
    ufw allow 80/tcp
    ufw allow 443/tcp
    ufw allow 443/udp
  else
    echo "==> UFW is installed but inactive (skipping firewall changes)."
  fi
fi

echo ""
echo "================================================================"
echo " Hostinger VPS bootstrap complete!"
echo " Next steps:"
echo " 1. Create $DEPLOY_PATH/.env (copy from deploy/vps/.env.production.example)"
echo "    and set your real DATABASE_URL."
echo " 2. Add your GitHub Actions SSH public key to ~/.ssh/authorized_keys."
echo " 3. Add VPS_HOST, VPS_USER, VPS_SSH_KEY to GitHub Repository Secrets."
echo " 4. Point DNS A record 'partytube-api.krida.cloud' -> this VPS IPv4."
echo " 5. Run the 'Deploy Backend to Hostinger VPS' GitHub Action."
echo "================================================================"
