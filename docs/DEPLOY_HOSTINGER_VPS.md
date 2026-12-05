# Deploy PartyTube Backend to Hostinger VPS (Docker + Caddy + GitHub Actions)

คู่มือย้ายระบบ Backend (`@partytube/backend`) จาก Plesk Node.js ไปรันบน **Hostinger VPS** ด้วย **Docker + Caddy (HTTPS อัตโนมัติ)** และ **GitHub Actions Auto Deploy** ภายใต้โดเมน `partytube-api.krida.cloud`

---

## Architecture

```text
GitHub Push (main)
   │
   ▼
GitHub Actions (.github/workflows/deploy.yml)
   ├─ 1. Build Docker image (apps/backend/Dockerfile, Prisma MySQL client)
   ├─ 2. Push to GHCR (ghcr.io/krizad/party-tube-backend:latest & :sha-<7>)
   └─ 3. SSH to Hostinger VPS
            ├─ Sync deploy/vps/{docker-compose.yml, Caddyfile, .env.production.example}
            ├─ docker compose pull backend caddy
            ├─ docker compose up -d --remove-orphans
            └─ Verify healthcheck (/health)
                    │
                    ▼
Hostinger VPS (/opt/partytube)
   ├─ partytube-caddy (:80, :443 TCP/UDP) ──► Auto Let's Encrypt SSL + WebSocket/Socket.IO
   └─ partytube-backend (:3001 internal)  ──► External MySQL (via DATABASE_URL in .env)
```

---

## Step 1 — Hostinger DNS (`krida.cloud`)

เข้าไปที่ **Hostinger hPanel -> Domains -> `krida.cloud` -> DNS / Nameservers** แล้วเพิ่ม Record:

| Type | Name | Points to | TTL |
| --- | --- | --- | --- |
| `A` | `partytube-api` | `<Hostinger VPS IPv4>` | `300` |

> หากมี Record เดิมของ `partytube-api` ชี้ไปที่ Plesk ให้ลบหรือแก้ไขให้ชี้ไปที่ IP ของ VPS ใหม่

---

## Step 2 — External MySQL Remote Access

เนื่องจาก Database MySQL อยู่ภายนอก VPS:

1. เปิดพอร์ต `3306` หรือ Whitelist **IPv4 ของ Hostinger VPS** บน Firewall ของเครื่อง/ผู้ให้บริการ MySQL (เช่น Plesk Firewall / Cloud Security Group)
2. ตรวจสอบสิทธิ์ผู้ใช้ MySQL ให้รองรับการเชื่อมต่อจาก IP ของ Hostinger VPS (เช่น `'dbuser'@'<VPS_IP>'` หรือ `'dbuser'@'%'`)
3. ทดสอบเชื่อมต่อจาก VPS ก่อนเริ่มรัน (ถ้ามี `mysql` client) หรือตรวจสอบหลังเปิด container ผ่าน `/health`

---

## Step 3 — One-time Hostinger VPS Setup

SSH เข้าไปที่ Hostinger VPS:

```bash
ssh root@<VPS_IP>
```

### 3.1 รัน Bootstrap Script (ติดตั้ง Docker + สร้าง `/opt/partytube` + เปิด Firewall 80/443)

```bash
curl -fsSL https://raw.githubusercontent.com/krizad/party-tube/main/deploy/vps/setup-vps.sh | bash
```

### 3.2 สร้างไฟล์ `/opt/partytube/.env`

```bash
curl -fsSL https://raw.githubusercontent.com/krizad/party-tube/main/deploy/vps/.env.production.example -o /opt/partytube/.env
nano /opt/partytube/.env
```

แก้ไขค่าสำคัญใน `/opt/partytube/.env`:

```env
API_DOMAIN=partytube-api.krida.cloud
BACKEND_IMAGE=ghcr.io/krizad/party-tube-backend:latest
NODE_ENV=production
PORT=3001
CORS_ORIGIN=https://your-frontend-domain.vercel.app
DATABASE_URL=mysql://DB_USER:DB_PASSWORD@MYSQL_HOST:3306/DB_NAME
LOG_TO_FILE=false
LOG_LEVEL=log
```

### 3.3 สร้าง SSH Deploy Key สำหรับ GitHub Actions

```bash
ssh-keygen -t ed25519 -C "github-actions-partytube" -f ~/.ssh/partytube_deploy -N ""
cat ~/.ssh/partytube_deploy.pub >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
cat ~/.ssh/partytube_deploy
```

คัดลอกเนื้อหา Private Key ทั้งหมด (ตั้งแต่ `-----BEGIN OPENSSH PRIVATE KEY-----` ถึง `-----END OPENSSH PRIVATE KEY-----`) ไปใส่ใน GitHub Secret `VPS_SSH_KEY`

---

## Step 4 — Configure GitHub Repository Secrets

ไปที่ GitHub Repo `krizad/party-tube` -> **Settings -> Secrets and variables -> Actions -> New repository secret**

| Secret Name | Required | Description / Example |
| --- | --- | --- |
| `VPS_HOST` | Yes | IPv4 ของ Hostinger VPS (เช่น `72.60.xx.xx`) |
| `VPS_USER` | Yes | SSH user บน VPS (เช่น `root` หรือ user ที่อยู่ในกลุ่ม `docker`) |
| `VPS_SSH_KEY` | Yes | Private key จาก `~/.ssh/partytube_deploy` |
| `VPS_PORT` | No | SSH port (default `22`) |
| `VPS_DEPLOY_PATH` | No | โฟลเดอร์ปลายทางบน VPS (default `/opt/partytube`) |

---

## Step 5 — Trigger Auto-Deploy & Verify

1. ไปที่แท็บ **Actions -> Deploy Backend to Hostinger VPS -> Run workflow** (หรือ push โค้ดเข้า `main`)
2. รอจน Job `build-and-push` และ `deploy` ผ่านทั้งหมด
3. ตรวจสอบ Health endpoint:

```bash
curl https://partytube-api.krida.cloud/health
```

ผลลัพธ์ที่ถูกต้องควรได้ HTTP `200` และ:

```json
{
  "status": "ok",
  "service": "partytube-api",
  "database": {
    "status": "connected"
  }
}
```

---

## Step 6 — Update Frontend (Vercel)

อัปเดต Environment Variables ของ Frontend (`apps/frontend`) ให้ชี้มาที่โดเมนใหม่:

- `NEXT_PUBLIC_API_URL=https://partytube-api.krida.cloud`
- `NEXT_PUBLIC_WS_URL=https://partytube-api.krida.cloud`

จากนั้น Redeploy Frontend เพื่อให้ Next.js build ฝัง URL ใหม่เข้า Client bundle

---

## Operations & Rollback

### ดู Logs บน VPS

```bash
cd /opt/partytube
docker compose ps
docker compose logs -f backend
docker compose logs -f caddy
```

### Rollback กลับไปยังเวอร์ชันก่อนหน้า

แก้ค่า `BACKEND_IMAGE` ใน `/opt/partytube/.env` เป็นแท็ก commit ก่อนหน้า เช่น:

```env
BACKEND_IMAGE=ghcr.io/krizad/party-tube-backend:sha-abc1234
```

แล้วรัน:

```bash
cd /opt/partytube
docker compose pull backend
docker compose up -d
```
