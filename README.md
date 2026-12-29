# 🎉 PartyTube - Turborepo Monorepo

> **Collaborative Real-time YouTube Music & Karaoke Queue for Parties**

PartyTube allows party hosts to project an interactive YouTube video player and live queue on a big screen (TV or laptop), while guests join instantly via QR code on their mobile phones to search, queue songs, and vote/manage the party playlist in real time.

---

## 🏗 Monorepo Architecture

PartyTube is built as a high-performance **Turborepo** monorepo using **pnpm**:

```
PartyTube/
├── apps/
│   ├── backend/             # NestJS API + Socket.io WebSocket Gateway + Prisma ORM
│   └── frontend/            # Next.js 15 (App Router) + Tailwind CSS + Lucide + Zustand + Sonner
├── packages/
│   ├── shared-types/        # Shared DTOs, Event contracts & Database models
│   ├── database/            # Prisma Schema, Migrations & SQLite/MySQL client
│   ├── tsconfig/            # Shared TypeScript configs (base, nextjs, nestjs)
│   └── eslint-config/       # Shared ESLint configuration
├── docker-compose.yml       # MySQL 8.0, Backend, Frontend & Adminer
├── turbo.json               # Turborepo task pipeline configuration
└── pnpm-workspace.yaml      # Monorepo workspace configuration
```

---

## 🚀 Getting Started

### Prerequisites
- Node.js >= 20.0.0
- pnpm >= 10.0.0
- Docker & Docker Compose (optional for MySQL)

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Configure Environment Variables
```bash
cp .env.example .env
cp .env.example packages/database/.env
cp .env.example apps/backend/.env
cp .env.example apps/frontend/.env.local
```

### 3. Initialize Database
```bash
pnpm --filter @partytube/database db:push
```

### 4. Run Development Servers
```bash
pnpm dev
```
- **Frontend App**: [http://localhost:3000](http://localhost:3000)
- **Backend API & WebSockets**: [http://localhost:3001](http://localhost:3001)

---

## 🧪 Testing & Building

```bash
# Run all unit tests across the monorepo
pnpm test

# Build all packages and apps with Turborepo caching
pnpm build
```

## Joining and running a party

Enter the six-character room code or scan the QR on the TV. The lobby checks the
room before asking for a nickname. The browser keeps recent rooms, favorites and
recent searches locally. A room-specific random key in browser storage lets a
guest keep their place after a rename or reconnect. Tabs in one browser profile
share guest ownership. Use separate browser profiles or devices for separate
guests. Clearing site data loses this identity and locally saved host access.

New rooms offer three presets. All start with requester rotation enabled and
guest seeking disabled. Friends skips automatically after two votes, Karaoke
enables singers and lyrics with voting off, and Moderated requires song approval
and host confirmation of skips at two votes. Change these in Room settings.

- **My songs** shows pending approvals and upcoming songs. The five-song limit
  includes requests awaiting review. Wait times are estimates based on the
  current playback position and known durations. An in-app alert appears when
  your track is first in line. Removing an upcoming song offers undo for eight seconds.
- **Party members** lets the host grant a connected guest co-host permissions
  to review requests, remove songs and reorder the queue when rotation is off.
  The grant expires on disconnect. The host retains room and TV controls.
- **Saved playlists** can save up to 50 current/upcoming or previously played
  songs. Auto DJ loops the selected list one song at a time when the approved
  queue is empty. Disabling it lets the current song finish. The selection
  resets on server restart, when the room empties or after a whole playlist fails.
- Use **PartyTube fullscreen** to keep lyrics, singer names, reactions and
  invitation QR codes visible. YouTube's own fullscreen only shows its iframe.
  During playback the host can show the guest QR on a separate TV for 15 seconds.
- **Party recap** counts tracks in the full played history, including skips,
  with repeat counts and up to 50 recent entries. Auto DJ is excluded from
  requester counts.

### Upgrading existing installations

Regenerate Prisma Client and rebuild shared types for both apps. The API startup
schema check adds nullable `QueueItem.requesterId` on SQLite and MySQL. When
`SKIP_SCHEMA_SYNC=true` or the API lacks ALTER privileges, apply the appropriate
[SQLite](packages/database/prisma/upgrade-requester.sqlite.sql) or
[MySQL](packages/database/prisma/upgrade-requester.mysql.sql) statement once
if the column is missing. Existing rows have no ownership key, so guests cannot
claim older entries by matching the nickname. Hosts can still manage them.

## Party controls and saved playlists

The Host can enable requester rotation, song approvals, Guest seeking, karaoke, and skip voting in **Room settings**. With requester rotation enabled, PartyTube interleaves upcoming songs by requester and keeps each requester's songs in order. Karaoke search adds a karaoke, lyrics, or official-video term to the query and displays any singer named when the track was added. In karaoke mode, PartyTube automatically looks up timed lyrics from [LRCLIB](https://lrclib.net/docs) and shows matching lines below the Host video. Playback continues when there is no reliable match.

**Saved playlists** stores played songs in the Host's browser. Reopen that panel in another room on the same browser to queue selected songs or the entire list. The browser also saves the current Host playback position and offers to resume the same queue entry after a reload.

To run the TV separately, choose **Set up TV display** on the Host page and open the TV link on the device connected to the big screen. The TV plays the queue and shows karaoke lyrics. The Host page keeps the room settings, queue, and remote playback controls. The TV link grants display access only, and the room uses one playback device at a time. Closing the Host page leaves the connected TV running.

During a short API outage the TV keeps playing within its current playback lease. Clients rejoin the same room automatically, and the TV reports its current position when it reconnects. If the song ends during the outage, the queue advances when the API returns. The API saves playback checkpoints about every eight seconds and after play, pause, and seek actions so a refreshed display can resume from the saved position.

For existing databases, add the new columns before starting the updated API. Use `pnpm --filter @partytube/database db:push` for local SQLite. If Prisma's schema engine is unavailable, apply [the SQLite upgrade script](packages/database/prisma/upgrade-party-features.sqlite.sql) once to that database. For an existing MySQL or MariaDB deployment, apply [the MySQL upgrade script](packages/database/prisma/upgrade-party-features.mysql.sql) once.

For restart recovery, apply [the MySQL restart recovery upgrade](packages/database/prisma/upgrade-restart-recovery.mysql.sql) once before starting this API version on an existing MySQL or MariaDB database. On SQLite, `db:push` applies the current schema, or apply [the SQLite restart recovery upgrade](packages/database/prisma/upgrade-restart-recovery.sqlite.sql) once after the first SQLite upgrade.

---

## 🐳 Running with Docker Compose

```bash
docker-compose up --build
```
- **Web App**: `http://localhost:3000`
- **API Server**: `http://localhost:3001`
- **Adminer DB UI**: `http://localhost:8080` (MySQL server: `mysql`, User: `root`, Password: `partysecret`, Database: `partytube`)

---

## 🎯 Key Features

1. **Zero-Quota YouTube Search**:
   - Uses `youtube-sr` InnerTube scraper + regex URL parser for 100% quota-free searches.
   - Supports direct URL paste (`youtu.be`, `youtube.com/watch?v=`, `youtube.com/shorts/`) for instant queue addition.
   - In-memory LRU cache with TTL for ultra-fast response times.

2. **Host Big-Screen Experience**:
   - Automated continuous playback (auto-advances to next queued track on video end).
   - Prominent 6-character room code & QR code display for guests to scan.
   - Host controls: Play/Pause, Skip Track, Volume slider, Fullscreen mode, and Queue reordering.

3. **Guest Mobile Experience**:
   - Instant join via QR code scan or room URL (no passwords required, just enter a nickname).
   - Live search tab with debounced keyword query & instant URL detection.
   - Live queue tab with "Now Playing" card, animated equalizer, and "Added by [Name]" badges.
   - Real-time toast feedback on queue actions via Sonner.

---

## 📄 License
MIT
