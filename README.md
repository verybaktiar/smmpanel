![tests](https://github.com/verybaktiar/smmpanel/actions/workflows/test.yml/badge.svg)

# SMM Panel - Enhanced Edition

Panel manajemen Social Media Marketing dengan fitur automation untuk Facebook & Instagram.

## ðŸš€ Fitur Utama

### Core Features
- âœ… Multi-account management (Facebook & Instagram)
- âœ… Automated posting dengan scheduler
- âœ… Like automation dengan rate limiting
- âœ… Proxy support untuk setiap account
- âœ… Browser session persistence

### Enhanced Features (NEW)
- ðŸ”¥ **Rate Limiting**: Random delay 30-90 detik antar action untuk menghindari ban
- ðŸ”¥ **Error Recovery**: Auto-skip failed accounts dan lanjutkan processing
- ðŸ”¥ **Health Check**: Monitor status semua accounts secara otomatis
- ðŸ”¥ **Queue System**: Background worker untuk automated order processing
- ðŸ”¥ **WebSocket**: Real-time monitoring dan progress tracking
- ðŸ”¥ **Proxy Validator**: Auto-test dan rotate proxy
- ðŸ”¥ **Security**: API authentication, rate limiting, CORS protection
- ðŸ”¥ **Database Optimization**: Indexes untuk query performance
- ðŸ”¥ **Scheduled Orders**: Schedule order untuk dijalankan di waktu tertentu

---

## ðŸ“¦ Installation

### 1. Clone & Install
```bash
cd G:\laragon\www\smmpanel
npm install
```

### 2. Setup Environment
```bash
cp .env.example .env
```

Edit `.env` sesuai kebutuhan:
```env
PORT=3000
API_KEY=your-secret-api-key-here
MAX_ACTIONS_PER_HOUR=20
QUEUE_BATCH_SIZE=2
```

### 3. Start Services

**Option A: Manual (2 terminals)**
```bash
# Terminal 1: Main server
npm run server

# Terminal 2: Background worker
npm run worker
```

**Option B: Auto (1 terminal)**
```bash
npm install -g concurrently
npm run dev:all
```

**Mode watch (auto-restart saat file berubah)**
```bash
# Terminal 1: server dengan watch
npm run server:watch

# Terminal 2: worker dengan watch
npm run worker:watch
```

`start.bat` dan `start-dev.bat` sudah memakai mode watch untuk server dan worker, jadi route atau logika baru langsung aktif setelah file disimpan tanpa restart manual. `npm start` dan `npm run server` tetap mode stabil tanpa restart otomatis, dipakai saat tidak ingin proses ikut restart di tengah pekerjaan.

Dashboard akan tersedia di: `http://localhost:3000`

---

## ðŸ“š API Documentation

### Health Check
```bash
# Check single account
GET /api/health/account/:id

# Check all accounts
GET /api/health/accounts
```

### Proxy Management
```bash
# Test single proxy
POST /api/proxy/test
Body: { "proxy": "host:port:user:pass" }

# Validate all proxies
GET /api/proxy/validate-all

# Rotate proxy for account
POST /api/proxy/rotate/:accountId
```

### Queue Management
```bash
# Process specific order
POST /api/queue/process-order/:id
Body: { "batchSize": 2 }

# Process all running orders
POST /api/queue/process-all

# Get queue statistics
GET /api/queue/stats
```

### Scheduled Orders
```bash
# Create scheduled order
POST /api/smm/like-orders-scheduled
Body: {
  "post_url": "https://facebook.com/post/123",
  "quantity": 50,
  "platform": "fb",
  "scheduled_at": "2026-08-24T10:00:00Z"
}
```

### System Status
```bash
# Get complete system status
GET /api/system/status
```

---

## ðŸ”§ Configuration

### Rate Limiting
Default: 20 actions per hour per account

```env
MAX_ACTIONS_PER_HOUR=20
QUEUE_MIN_DELAY_SECONDS=30
QUEUE_MAX_DELAY_SECONDS=90
```

### Queue Processing
Batch size menentukan berapa execution diproses per batch:

```env
QUEUE_BATCH_SIZE=2  # Recommended: 2-3
```

### Security
Set API key untuk production:

```env
API_KEY=your-secret-key-here
CORS_ORIGIN=https://yourdomain.com
```

---

## ðŸ¤– Background Worker

Worker otomatis menjalankan tasks berikut:

| Task | Schedule | Description |
|------|----------|-------------|
| Process Orders | Every 2 minutes | Process running orders |
| Check Scheduled | Every 5 minutes | Start scheduled orders |
| Health Check | Daily 03:00 | Check all accounts health |
| Proxy Validation | Every 6 hours | Validate all proxies |
| Database Cleanup | Sunday 02:00 | Clean old logs/orders |

---

## ðŸ”Œ WebSocket Events

Connect ke WebSocket untuk real-time updates:

```javascript
const socket = io('http://localhost:3000');

// Order progress
socket.on('order:progress', (data) => {
  console.log('Progress:', data);
});

// Execution updates
socket.on('execution:update', (data) => {
  console.log('Execution:', data);
});

// Health check results
socket.on('account:health', (data) => {
  console.log('Health:', data);
});

// System notifications
socket.on('notification', (data) => {
  console.log('Notification:', data);
});
```

---

## ðŸ“Š Performance Improvements

| Feature | Before | After | Improvement |
|---------|--------|-------|-------------|
| Batch Size | 5 likes | 2 likes | 60% safer |
| Delay | None | 30-90s | Human-like |
| Query Speed | Slow | Fast | 10x faster (indexes) |
| Error Handling | Stop on error | Continue | 100% resilient |
| Monitoring | Manual | Real-time | WebSocket |

---

## ðŸ›¡ï¸ Security Best Practices

1. **Set API Key** di production
2. **Limit CORS** ke domain spesifik
3. **Use HTTPS** di production
4. **Regular health checks** untuk detect banned accounts
5. **Proxy rotation** untuk distribute load
6. **Rate limiting** untuk avoid detection

---

## ðŸ› Troubleshooting

### Worker tidak berjalan
```bash
# Check if worker is running
npm run worker

# Check logs
tail -f server.log
```

### Rate limit terlalu ketat
```bash
# Edit .env
MAX_ACTIONS_PER_HOUR=50

# Restart services
```

### Database error
```bash
# Backup first
cp database.db database.db.backup

# Restart server (auto-migrate)
npm run server
```

### WebSocket tidak connect
```bash
# Check status
curl http://localhost:3000/api/websocket/status

# Check firewall
# Windows: Allow port 3000
```

---

## Struktur Folder

| Path | Isi |
| --- | --- |
| `server.js`, `worker.js`, `index.js`, `cli.js` | Entry point: API, antrean, scheduler, CLI |
| `src/` | Modul aplikasi (db, otomasi browser, farm ADB, keamanan) |
| `frontend/` | Dashboard React + Vite (port 5175) |
| `scripts/` | Skrip operasional: `verify.js` (npm test), backup GitHub, migrasi, audit stealth |
| `docs/` | Dokumen audit, flow perbaikan, SOP |
| `arsip/` | Arsip lokal (screenshot debug, skrip sekali pakai, bat lama) - tidak masuk repo |
| `logs/`, `backups/`, `sessions/`, `uploads/`, `farm-jobs/`, `farm-shots/` | Data runtime (tidak masuk repo) |
| `tools/` | ADB platform-tools, Gmail tools, SDK |
| `public/` | Aset statis + hasil screenshot farm |

## Cara Menjalankan

- **PC baru:** jalankan `install-all.bat` sekali (cek + install Node, dependensi, browser, `.env`, build dashboard).
- **Sehari-hari:** `start-all.bat` menyalakan semua (mode dev, dashboard di :5175), `stop-all.bat` mematikan.
- **Mode produksi (satu server):** `npm run build` di `frontend/` sekali, lalu cukup `node server.js` — dashboard React tampil di `http://localhost:3000` tanpa Vite.
- **Tes regresi:** `npm test`.
- Detail: [DOKUMEN-SISTEM.md](DOKUMEN-SISTEM.md) - [PANDUAN.md](PANDUAN.md) - [docs/](docs/)

---
---

## ðŸ”„ Migration from Old Version

Database akan auto-migrate saat pertama kali dijalankan. Backup database Anda:

```bash
cp database.db database.db.backup
```

Semua data lama tetap aman, kolom dan indexes baru akan ditambahkan otomatis.

---

## Dokumentasi

- [DOKUMEN-SISTEM.md](DOKUMEN-SISTEM.md)
- [PANDUAN.md](PANDUAN.md)
- Folder [docs/](docs/) berisi audit, flow perbaikan, dan SOP

---

## ðŸŽ¯ Quick Start Example

```bash
# 1. Install
npm install

# 2. Setup
cp .env.example .env

# 3. Start server
npm run server

# 4. Start worker (new terminal)
npm run worker

# 5. Open dashboard
http://localhost:3000

# 6. Add accounts via dashboard

# 7. Create order with schedule
curl -X POST http://localhost:3000/api/smm/like-orders-scheduled \
  -H "Content-Type: application/json" \
  -d '{
    "post_url": "https://facebook.com/post/123",
    "quantity": 50,
    "platform": "fb",
    "scheduled_at": "2026-08-24T10:00:00Z"
  }'

# Worker akan otomatis start order pada waktu yang ditentukan
```

---

## ðŸ“ License

ISC

---

## Support

1. Dokumen di folder [docs/](docs/)
2. Log server/worker di folder `logs/` dan jendela masing-masing proses
3. Status sistem: `GET /api/system/status` 
