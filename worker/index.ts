import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { db } from "../lib/db";
import { whatsappAdapter, clearLocalSession, sessionPath, type Adapter } from "./adapter";
import { recordReceipt, recoverInterrupted, sendNext, storeIncoming, parallelLimit } from "./queue";

let adapter: Adapter | undefined;
let generation = 0;
let online = false;
let requiresPairing = false;
let lastBeat = 0;
let revision = "";
let stopping = false;
let retryAt = 0;
let consecutiveFailures = 0;
let connectedAt = 0;
let busySince = 0;
let startAt = 0;
let pairPhone: string | undefined;

function scheduleReconnect() {
  const now = Date.now();
  if (connectedAt && now - connectedAt >= 120000) consecutiveFailures = 0;
  connectedAt = 0;
  const delay = Math.min(120, 10 * 2 ** Math.min(consecutiveFailures,4));
  consecutiveFailures++;
  retryAt = now + delay * 1000;
  return `reconnect dalam ${delay} detik`;
}

function guarded(task: Promise<unknown>) {
  void task.catch(error => {
    console.error("Worker gagal menyimpan perubahan",error instanceof Error ? error.name : "");
    process.exit(1);
  });
}

async function closeAdapter(unlink = false) {
  generation++;
  online = false;
  startAt = 0;
  const current = adapter;
  adapter = undefined;
  if (current) await current.close(unlink);
  else if (unlink) await clearLocalSession();
}

async function start(phone?:string) {
  const version = ++generation;
  const currentRevision = revision;
  startAt = Date.now();
  const isCurrent = () => version === generation && !stopping && !requiresPairing;
  await db.query("UPDATE connection SET state='waiting',detail=NULL WHERE revision=$1",[currentRevision]);
  adapter = whatsappAdapter({
    pairing(kind,value) {
      if (!isCurrent()) return;
      startAt = 0;
      guarded(db.query(`UPDATE connection SET state='waiting',qr=$2,pair_code=$3,
        expires_at=now()+($4::int*interval '1 second') WHERE revision=$1`,
      [currentRevision,kind==="qr"?value:null,kind==="code"?value:null,kind==="qr"?60:180]));
    },
    ready() {
      if (!isCurrent()) return;
      online = true;
      retryAt = 0;
      connectedAt = Date.now();
      console.info("[WA] Terhubung.");
      pairPhone = undefined;
      startAt = 0;
      guarded(db.query("UPDATE connection SET state='online',qr=NULL,pair_code=NULL,expires_at=NULL,detail=NULL WHERE revision=$1",[currentRevision]));
    },
    disconnected(relink,reason) {
      if (!isCurrent()) return;
      online = false;
      startAt = 0;
      if (relink) {
        requiresPairing = true;
        retryAt = 0;
      }
      console.warn("[WA] Terputus",reason,relink?"perlu pairing ulang":scheduleReconnect());
      guarded(db.query("UPDATE connection SET state=$2,qr=NULL,pair_code=NULL,expires_at=NULL WHERE revision=$1",
        [currentRevision,relink?"relink":"offline"]));
    },
    incoming(message) { if (isCurrent()) guarded(storeIncoming(message)); },
    receipt(id,ack) { if (isCurrent()) guarded(recordReceipt(id,ack)); }
  },phone);
  void adapter.start().catch(error => {
    if (!isCurrent()) return;
    online = false;
    startAt = 0;
    const kind = error instanceof Error && /^[A-Za-z0-9_]{1,48}$/.test(error.name) ? error.name : "UnknownError";
    console.warn("[WA] Gagal membuka WhatsApp Web",kind,scheduleReconnect());
    guarded(db.query(`UPDATE connection SET state=CASE WHEN state='relink' THEN state ELSE 'offline' END,qr=NULL,pair_code=NULL,expires_at=NULL,
      detail='Koneksi WhatsApp belum siap. Worker akan mencoba menyambung kembali.' WHERE revision=$1`,[currentRevision]));
  });
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL wajib diisi.");
  const lock = await db.connect();
  lock.on("error", () => { console.error("[Worker] Koneksi pengunci PostgreSQL putus."); process.exit(1); });
  if (!(await lock.query("SELECT pg_try_advisory_lock(51002) AS acquired")).rows[0].acquired) throw new Error("Worker aktif sudah memegang antrean.");
  console.info("[Worker] Mulai. Direktori sesi WhatsApp",sessionPath, "| Paralel maksimum",parallelLimit);
  await recoverInterrupted();
  await db.query("UPDATE connection SET state=CASE WHEN state='relink' THEN state ELSE 'offline' END,qr=NULL,pair_code=NULL,expires_at=NULL");
  const server = createServer((req,res) => {
    if (req.url !== "/health") { res.writeHead(404).end(); return; }
    res.writeHead(!stopping && Date.now()-lastBeat < 15000 ? 200 : 503,{"Content-Type":"application/json"}).end(JSON.stringify({worker:!stopping && Date.now()-lastBeat < 15000}));
  });
  server.listen(Number(process.env.PORT || 3001),"0.0.0.0");
  const heartbeat = setInterval(() => {
    if (stopping) return;
    if ((busySince && Date.now()-busySince > 90000) || (startAt && Date.now()-startAt > 120000)) {
      console.error("[Worker] Restart akibat timeout",busySince ? "operasi worker" : "startup WhatsApp");
      process.exit(1);
    }
    guarded(db.query("UPDATE connection SET heartbeat=now()").then(() => { lastBeat = Date.now(); }));
  },3000);
  for (const signal of ["SIGTERM","SIGINT"] as const) process.on(signal,() => { console.info("[Worker] Menerima",signal,"menutup Chromium sebelum berhenti."); stopping = true; online = false; });
  await db.query("UPDATE connection SET heartbeat=now()");
  lastBeat = Date.now();
  while (!stopping) {
    const {rows:[state]} = await db.query("SELECT revision,command,command_phone,enabled,state FROM connection");
    if (state.command) {
      requiresPairing = false;
      revision = state.revision;
      pairPhone = state.command === "number" ? state.command_phone : undefined;
      retryAt = 0;
      consecutiveFailures = 0;
      connectedAt = 0;
      busySince = Date.now();
      try { await closeAdapter(state.command === "disconnect"); }
      catch {
        if (state.command !== "disconnect") throw new Error("[Worker] Chromium gagal ditutup saat menyambung ulang. Profil sesi dipertahankan.");
        await clearLocalSession();
        await db.query(`UPDATE connection SET detail='Sesi lokal dihapus. Cek Perangkat tertaut di HP untuk memastikan perangkat sudah dilepas.'
          WHERE revision=$1`,[revision]);
      }
      const claimed = await db.query("UPDATE connection SET command=NULL,command_phone=NULL WHERE revision=$1",[revision]);
      if (claimed.rowCount && state.enabled) await start(pairPhone);
      busySince = 0;
    } else if (requiresPairing || state.state === "relink") {
      if (adapter) {
        busySince = Date.now();
        await closeAdapter();
        busySince = 0;
      }
    } else if (state.enabled && (!adapter || (retryAt && Date.now()>=retryAt))) {
      revision = state.revision;
      retryAt = 0;
      busySince = Date.now();
      await closeAdapter();
      await start(pairPhone);
      busySince = 0;
    } else if (adapter && online) {
      busySince = Date.now();
      await sendNext(adapter,revision,() => online && !stopping);
      busySince = 0;
    }
    await sleep(1000);
  }
  clearInterval(heartbeat);
  await closeAdapter();
  await db.query("UPDATE connection SET state=CASE WHEN state='relink' THEN state ELSE 'offline' END,qr=NULL,pair_code=NULL,expires_at=NULL,heartbeat=NULL");
  server.close();
  lock.release();
  await db.end();
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Worker berhenti."); process.exit(1); });
