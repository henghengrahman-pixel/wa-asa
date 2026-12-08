import { db, transaction } from "../lib/db";
import type { Adapter } from "./adapter";

export async function recoverInterrupted() {
  await db.query("UPDATE messages SET status='review',error='Worker berhenti saat pengiriman. Cek riwayat WhatsApp.' WHERE status='sending'");
}

export async function recordReceipt(id:string,ack:number) {
  if (ack < -1 || ack > 4 || ack === 0) return;
  await transaction(async client => {
    await client.query(`INSERT INTO receipts VALUES($1,$2) ON CONFLICT(wa_id) DO UPDATE SET
      ack=CASE WHEN greatest(receipts.ack,EXCLUDED.ack)>=2 THEN greatest(receipts.ack,EXCLUDED.ack)
      WHEN EXCLUDED.ack=-1 THEN -1 WHEN receipts.ack=-1 THEN -1 ELSE greatest(receipts.ack,EXCLUDED.ack) END`,[id,ack]);
    await client.query(`UPDATE messages SET status=CASE WHEN r.ack>=3 THEN 'read' WHEN r.ack=2 THEN 'delivered'
      WHEN r.ack=-1 THEN 'failed' ELSE 'sent' END::delivery_status,
      error=CASE WHEN r.ack=-1 THEN 'WhatsApp melaporkan pengiriman gagal.' END
      FROM receipts r WHERE messages.wa_id=r.wa_id AND r.wa_id=$1`,[id]);
  });
}

export async function storeIncoming(message:{id:string;phone:string;body:string;date:Date}) {
  await transaction(async client => {
    const optOut = /^(stop|berhenti|unsubscribe)$/i.test(message.body.trim());
    if (optOut) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[message.phone]);
      if ((await client.query("SELECT 1 FROM messages WHERE wa_id=$1",[message.id])).rowCount) return;
      await client.query(`INSERT INTO contacts(phone,name,opted_out_at,deleted_at) VALUES($1,$1,now(),now())
        ON CONFLICT(phone) DO UPDATE SET opted_out_at=COALESCE(contacts.opted_out_at,now())`,[message.phone]);
    }
    await client.query(`INSERT INTO messages(phone,direction,body,status,wa_id,created_at)
      VALUES($1,'in',$2,'delivered',$3,$4) ON CONFLICT(wa_id) DO NOTHING`,[message.phone,message.body,message.id,message.date]);

  });
}

type Job = {id:string;phone:string;body:string;campaign_id:string|null};

const configuredParallelLimit = Number(process.env.WA_PARALLEL_LIMIT ?? "5");
export const parallelLimit = Number.isInteger(configuredParallelLimit) && configuredParallelLimit >= 2 && configuredParallelLimit <= 200
  ? configuredParallelLimit : 5;

export async function sendNext(adapter:Adapter, revision:string, connected:()=>boolean) {
  if (!connected()) return false;
  const {rows:[first]} = await db.query<Job & {delivery_mode:string|null}>(`SELECT m.id,m.phone,m.body,m.campaign_id,c.delivery_mode FROM messages m
    LEFT JOIN campaigns c ON c.id=m.campaign_id WHERE m.status='queued'
      AND (c.id IS NULL OR (c.cancelled_at IS NULL AND c.scheduled_at<=now())) ORDER BY m.created_at,m.id LIMIT 1`);
  if (!first) return false;
  if (first.delivery_mode !== "parallel") return sendJob(first,adapter,revision,connected);
  const {rows} = await db.query<Job>(`SELECT id,phone,body,campaign_id FROM messages
    WHERE campaign_id=$1 AND status='queued' ORDER BY created_at,id LIMIT $2`,[first.campaign_id,parallelLimit]);
  const results = await Promise.allSettled(rows.map(job=>sendJob(job,adapter,revision,connected)));
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return results.some(result=>result.status === "fulfilled" && result.value);
}

async function sendJob(job:Job,adapter:Adapter,revision:string,connected:()=>boolean) {
  if (!connected()) return false;
  let recipient;
  try { recipient = await adapter.findRecipient(job.phone); }
  catch {
    if (connected()) await db.query("UPDATE messages SET status='failed',error='WhatsApp gagal memeriksa nomor tujuan.' WHERE id=$1 AND status='queued' AND EXISTS(SELECT 1 FROM connection WHERE revision=$2 AND state='online')",[job.id,revision]);
    return true;
  }
  if (!connected()) return false;
  const started = await transaction(async client => {
    const state = await client.query("SELECT 1 FROM connection WHERE revision=$1 AND state='online' AND enabled AND command IS NULL",[revision]);
    if (!state.rowCount || !connected()) return false;
    if (job.campaign_id) {
      const campaign = await client.query("SELECT 1 FROM campaigns WHERE id=$1 AND cancelled_at IS NULL FOR SHARE",[job.campaign_id]);
      if (!campaign.rowCount) return false;
      const consent = await client.query(`SELECT 1 FROM contacts WHERE phone=$1 AND consent_at IS NOT NULL
        AND opted_out_at IS NULL AND deleted_at IS NULL FOR UPDATE`,[job.phone]);
      if (!consent.rowCount) {
        await client.query("UPDATE messages SET status='failed',error='Persetujuan kontak sudah tidak aktif.' WHERE id=$1 AND status='queued'",[job.id]);
        return false;
      }
    }
    const result = await client.query(`UPDATE messages SET status=$2::delivery_status,attempted_at=CASE WHEN $2::delivery_status='sending' THEN now() END,
      error=$3 WHERE id=$1 AND status='queued'`,[job.id,recipient ? "sending" : "invalid",recipient ? null : "Nomor tidak terdaftar di WhatsApp."]);
    return !!recipient && !!result.rowCount;
  });
  if (!started || !recipient) return true;
  if (!connected()) {
    await transaction(async client => {
      const campaign = job.campaign_id
        ? await client.query("SELECT cancelled_at FROM campaigns WHERE id=$1 FOR SHARE",[job.campaign_id])
        : null;
      const cancelled = Boolean(campaign?.rows[0]?.cancelled_at);
      await client.query("UPDATE messages SET status=$2,attempted_at=NULL,error=$3 WHERE id=$1 AND status='sending'",
        [job.id,cancelled ? "cancelled" : "queued",cancelled ? "Kampanye dibatalkan oleh admin." : null]);
    });
    return false;
  }
  let waId;
  try { waId = await adapter.send(recipient,job.body); }
  catch {
    await db.query("UPDATE messages SET status='review',error='Hasil pengiriman belum diketahui. Cek riwayat WhatsApp.' WHERE id=$1 AND status='sending'",[job.id]);
    return true;
  }
  await transaction(async client => {
    await client.query("INSERT INTO receipts VALUES($1,0) ON CONFLICT DO NOTHING",[waId]);
    const {rows:[receipt]} = await client.query("SELECT ack FROM receipts WHERE wa_id=$1 FOR UPDATE",[waId]);
    const state = receipt.ack >= 3 ? "read" : receipt.ack === 2 ? "delivered" : receipt.ack === -1 ? "failed" : "sent";
    await client.query("UPDATE messages SET status=$2,wa_id=$3,sent_at=now(),error=$4 WHERE id=$1 AND status='sending'",
      [job.id,state,waId,state === "failed" ? "WhatsApp melaporkan pengiriman gagal." : null]);
  });
  return true;
}
