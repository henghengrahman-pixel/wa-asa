import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminSession, changePassword, login, logout } from "../../../lib/auth";
import { db, transaction } from "../../../lib/db";
import { jakartaSchedule, labels, normalizePhone, parseContacts } from "../../../lib/domain";
import { createCampaign, preview } from "../../../lib/campaign";
import QRCode from "qrcode";

const json = (data: unknown, status = 200) => NextResponse.json(data, {status,headers:{"Cache-Control":"no-store"}});
const fail = (error: string, status = 400) => json({error},status);
type Context = {params: Promise<{action:string}>};
const phoneSchema = z.string().max(40).transform(value => normalizePhone(value)).pipe(z.string());
const draftSchema = z.object({name:z.string().trim().min(1).max(100),phones:z.array(phoneSchema).min(1).max(5000),
  templateIds:z.array(z.uuid()).min(1).max(30),random:z.boolean(),deliveryMode:z.enum(["sequential","parallel"]).optional(),requestId:z.uuid(),schedule:z.string().max(30).optional()});
const statusNames = Object.keys(labels);

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  const host = process.env.APP_ORIGIN ?? req.nextUrl.origin;
  return origin === host;
}

export async function GET(req: NextRequest, context: Context) {
  if (!await adminSession()) return fail("Silakan masuk kembali.",401);
  const {action} = await context.params;
  const p = req.nextUrl.searchParams;
  switch (action) {
    case "connection": {
      const {rows:[row]} = await db.query(`SELECT enabled,
        CASE WHEN heartbeat > now()-interval '15 seconds' THEN state ELSE 'offline' END AS state,
        CASE WHEN heartbeat > now()-interval '15 seconds' AND expires_at>now() THEN qr END AS qr,
        CASE WHEN heartbeat > now()-interval '15 seconds' AND expires_at>now() THEN pair_code END AS code,
        expires_at,detail FROM connection`);
      const {qr,...safe} = row;
      return json({...safe,image:qr ? await QRCode.toDataURL(qr,{width:196,margin:2}) : null});
    }
    case "contacts":
      return json((await db.query("SELECT phone,name,consent_at,opted_out_at,consent_note FROM contacts WHERE deleted_at IS NULL ORDER BY name,phone")).rows);
    case "templates":
      return json((await db.query("SELECT * FROM templates ORDER BY name,id")).rows);
    case "campaigns":
      return json((await db.query(`SELECT c.id,c.name,c.scheduled_at,c.created_at,c.cancelled_at,count(m.id)::int AS total,
        count(*) FILTER(WHERE m.status IN ('sent','delivered','read'))::int AS sent,
        count(*) FILTER(WHERE m.status='invalid')::int AS invalid,
        count(*) FILTER(WHERE m.status='failed')::int AS failed,
        count(*) FILTER(WHERE m.status IN ('queued','sending'))::int AS pending,
        count(*) FILTER(WHERE m.status='review')::int AS review,
        count(*) FILTER(WHERE m.status='cancelled')::int AS cancelled
        FROM campaigns c LEFT JOIN messages m ON m.campaign_id=c.id WHERE c.report_reset_at IS NULL GROUP BY c.id ORDER BY c.created_at DESC`)).rows);
    case "report": {
      const id = z.uuid().safeParse(p.get("id"));
      if (!id.success) return fail("Pilih kampanye.");
      const status = p.get("status");
      if (status && !statusNames.includes(status)) return fail("Status tidak tersedia.");
      const {rows} = await db.query(`SELECT phone,recipient_name,template_name,body,status,error,wa_id,sent_at
        FROM messages WHERE campaign_id=$1 AND EXISTS(SELECT 1 FROM campaigns WHERE id=$1 AND report_reset_at IS NULL) AND ($2::text IS NULL OR status::text=$2) ORDER BY phone`, [id.data,status || null]);
      if (p.get("csv") !== "1") return json(rows);
      const cell = (value: unknown) => {
        const str = value instanceof Date ? value.toISOString() : String(value ?? "");
        return '"' + (/^\s*[=+\-@\t\r\n]/.test(str) ? "'" : "") + str.replaceAll('"','""') + '"';
      };
      const csv = rows.map(r => [r.phone,r.recipient_name,r.template_name,r.body,labels[r.status as keyof typeof labels],r.error,r.wa_id,r.sent_at].map(cell).join(","));
      return new Response("\uFEFF" + ["Nomor,Nama,Template,Pesan,Status,Keterangan,ID WhatsApp,Waktu UTC",...csv].join("\r\n"), {headers:{"Cache-Control":"no-store","Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="laporan-kampanye.csv"'}});
    }
    case "inbox":
      return json((await db.query(`WITH latest AS (
        SELECT DISTINCT ON (phone) phone,body,created_at FROM messages WHERE inbox_cleared_at IS NULL ORDER BY phone,created_at DESC,id DESC
      ), counts AS (
        SELECT phone,count(*) FILTER(WHERE direction='in' AND NOT seen)::int AS unread,
        max(created_at) FILTER(WHERE direction='in') AS last_in,
        max(created_at) FILTER(WHERE direction='out' AND campaign_id IS NULL AND status IN ('sent','delivered','read')) AS last_reply
        FROM messages WHERE inbox_cleared_at IS NULL GROUP BY phone
      ) SELECT l.*,COALESCE(c.name,l.phone) AS name,counts.unread,
        COALESCE(counts.last_in>COALESCE(counts.last_reply,'-infinity'),false) AS unanswered
        FROM latest l JOIN counts USING(phone) LEFT JOIN contacts c ON c.phone=l.phone AND c.deleted_at IS NULL ORDER BY l.created_at DESC`)).rows);
    case "chat": {
      const phone = normalizePhone(p.get("phone") ?? "");
      if (!phone) return fail("Nomor tidak valid.");
      return json((await db.query(`SELECT id,direction,body,status,error,campaign_id,created_at,seen FROM messages
        WHERE phone=$1 AND inbox_cleared_at IS NULL AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM messages WHERE id=$2 AND phone=$1))
        ORDER BY created_at DESC,id DESC LIMIT 100`, [phone,z.uuid().safeParse(p.get("before")).data ?? null])).rows.reverse());
    }
    default: return fail("Halaman tidak ditemukan.",404);
  }
}

export async function POST(req: NextRequest, context: Context) {
  if (!sameOrigin(req)) return fail("Asal permintaan tidak diizinkan.",403);
  const {action} = await context.params;
  let body: unknown;
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 1000000) return fail("Ukuran data melebihi 1 MB.",413);
    body = JSON.parse(raw);
  } catch { return fail("Data permintaan tidak valid."); }
  try {
    if (action === "login") {
      const data = z.object({id:z.string().trim().toLowerCase().regex(/^[a-z0-9_.-]{3,64}$/),password:z.string().min(1).max(128)}).parse(body);
      const ip = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim().slice(0,80) || "local";
      const result = await login(data.id,data.password,ip);
      return result === "ok" ? json({ok:true}) : fail(result === "limited" ? "Terlalu banyak percobaan. Coba lagi dalam 15 menit." : "ID admin atau password salah.",result === "limited" ? 429 : 401);
    }
    const admin = await adminSession();
    if (!admin) return fail("Silakan masuk kembali.",401);
    switch (action) {
      case "logout": await logout(admin.token); break;
      case "password": {
        const data = z.object({current:z.string().min(1).max(128),next:z.string().min(12).max(128)}).parse(body);
        if (!await changePassword(admin.id,data.current,data.next)) return fail("Password saat ini salah.");
        break;
      }
      case "theme": {
        const {theme} = z.object({theme:z.enum(["dark","light"])}).parse(body);
        await db.query("UPDATE admins SET theme=$2 WHERE id=$1",[admin.id,theme]);
        break;
      }
      case "clear-data": {
        const {target} = z.object({target:z.enum(["inbox","reports","session"]),confirmed:z.literal(true)}).parse(body);
        if (target === "session") {
          await db.query(`UPDATE connection SET command='disconnect',command_phone=NULL,revision=revision+1,
            qr=NULL,pair_code=NULL,expires_at=NULL,detail=NULL,enabled=false,state='offline'`);
          return json({queued:true});
        }
        if (target === "inbox") {
          const cleared = await db.query(`UPDATE messages SET inbox_cleared_at=now()
            WHERE inbox_cleared_at IS NULL AND status NOT IN ('queued','sending')`);
          return json({updated:cleared.rowCount});
        }
        const cleared = await db.query(`UPDATE campaigns c SET report_reset_at=now() WHERE c.report_reset_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.campaign_id=c.id AND m.status IN ('queued','sending','review'))`);
        return json({updated:cleared.rowCount});
      }
      case "connection": {
        const data = z.object({mode:z.enum(["qr","number","disconnect","reconnect"]),phone:phoneSchema.optional()}).parse(body);
        if (data.mode === "number" && !data.phone) return fail("Masukkan nomor WhatsApp.");
        await db.query(`UPDATE connection SET command=$1,command_phone=$2,revision=revision+1,qr=NULL,pair_code=NULL,
          expires_at=NULL,detail=NULL,enabled=($1<>'disconnect'),state=CASE WHEN $1='disconnect' THEN 'offline' ELSE 'waiting' END`,[data.mode,data.phone ?? null]);
        break;
      }
      case "contact": {
        const data = z.object({phone:phoneSchema,name:z.string().trim().min(1).max(120),edit:z.boolean(),originalPhone:phoneSchema.optional(),
          consent:z.boolean(),optedOut:z.boolean(),note:z.string().trim().max(300)}).parse(body);
        if (data.consent && !data.optedOut && !data.note) return fail("Catat sumber persetujuan kontak.");
        if (data.edit && data.originalPhone && data.originalPhone !== data.phone) {
          const changed = await transaction(async client => {
            const old = await client.query("SELECT 1 FROM contacts WHERE phone=$1 AND deleted_at IS NULL FOR UPDATE",[data.originalPhone]);
            if (!old.rowCount) return false;
            const inserted = await client.query(`INSERT INTO contacts(phone,name,consent_at,opted_out_at,consent_note)
              VALUES($1,$2,NULL,CASE WHEN $3 THEN now() END,'') ON CONFLICT(phone) DO NOTHING`,[data.phone,data.name,data.optedOut]);
            if (!inserted.rowCount) return false;
            await client.query("UPDATE contacts SET deleted_at=now(),consent_at=NULL WHERE phone=$1",[data.originalPhone]);
            return true;
          });
          if (!changed) return fail("Nomor baru sudah digunakan atau kontak lama sudah dihapus.",409);
          return json({ok:true});
        }
        const query = data.edit
          ? `UPDATE contacts SET name=$2,consent_at=CASE WHEN $3 THEN COALESCE(consent_at,now()) END,
             opted_out_at=CASE WHEN $4 THEN COALESCE(opted_out_at,now()) END,consent_note=$5 WHERE phone=$1 AND deleted_at IS NULL`
          : `INSERT INTO contacts(phone,name,consent_at,opted_out_at,consent_note)
             VALUES($1,$2,CASE WHEN $3 THEN now() END,CASE WHEN $4 THEN now() END,$5)
             ON CONFLICT(phone) DO UPDATE SET name=EXCLUDED.name,deleted_at=NULL,consent_at=EXCLUDED.consent_at,
             opted_out_at=COALESCE(contacts.opted_out_at,EXCLUDED.opted_out_at),consent_note=EXCLUDED.consent_note WHERE contacts.deleted_at IS NOT NULL`;
        const result = await db.query(query,[data.phone,data.name,data.consent,data.optedOut,data.note]);
        if (!result.rowCount) return fail(data.edit ? "Kontak sudah tidak tersedia." : "Nomor sudah ada.",409);
        break;
      }
      case "contact-delete": {
        const {phone} = z.object({phone:phoneSchema}).parse(body);
        await db.query("UPDATE contacts SET deleted_at=now(),consent_at=NULL WHERE phone=$1 AND deleted_at IS NULL",[phone]);
        break;
      }
      case "contact-bulk": {
        const selection = z.array(phoneSchema).min(1).max(30000);
        const data = z.discriminatedUnion("action", [
          z.object({action:z.literal("delete"),phones:selection}),
          z.object({action:z.literal("consent"),phones:selection,note:z.string().trim().min(1).max(300),confirmed:z.literal(true)})
        ]).parse(body);
        if (data.action === "consent") {
          const updated = await db.query(`UPDATE contacts SET consent_at=now(),consent_note=$2
            WHERE phone=ANY($1::text[]) AND deleted_at IS NULL AND opted_out_at IS NULL AND consent_at IS NULL`,[data.phones,data.note]);
          return json({updated:updated.rowCount});
        }
        return json(await transaction(async client => {
          const deleted = await client.query<{phone:string}>(`UPDATE contacts SET deleted_at=now(),consent_at=NULL
            WHERE phone=ANY($1::text[]) AND deleted_at IS NULL RETURNING phone`,[data.phones]);
          if (deleted.rows.length) await client.query(`UPDATE messages SET status='failed',error='Kontak dihapus sebelum pengiriman.'
            WHERE phone=ANY($1::text[]) AND campaign_id IS NOT NULL AND status='queued'`,[deleted.rows.map(row=>row.phone)]);
          return {updated:deleted.rowCount};
        }));
      }
      case "import": {
        const {csv} = z.object({csv:z.string().max(500000)}).parse(body);
        let entries;
        try { entries = parseContacts(csv); } catch { return fail("CSV tidak terbaca. Gunakan kolom nama,nomor dan tanda kutip CSV yang lengkap."); }
        if (entries.length > 5000) return fail("Maksimal 5.000 baris per impor.");
        return json(await transaction(async client => {
          const result = {added:0,duplicates:[] as number[],invalid:[] as number[]};
          for (const row of entries) {
            if (!row.phone || !row.name || row.name.length>120 || !row.correctColumns) { result.invalid.push(row.line); continue; }
            const added = await client.query(`INSERT INTO contacts(phone,name) VALUES($1,$2)
              ON CONFLICT(phone) DO UPDATE SET name=EXCLUDED.name,deleted_at=NULL,consent_at=NULL,consent_note=''
              WHERE contacts.deleted_at IS NOT NULL`,[row.phone,row.name]);
            if (added.rowCount) result.added++; else result.duplicates.push(row.line);
          }
          return result;
        }));
      }
      case "template": {
        const data = z.object({id:z.uuid().optional(),name:z.string().trim().min(1).max(100),body:z.string().trim().min(1).max(4000)}).parse(body);
        if (data.id) {
          if (!(await db.query("UPDATE templates SET name=$1,body=$2 WHERE id=$3",[data.name,data.body,data.id])).rowCount) return fail("Template sudah tidak tersedia.",404);
        } else await db.query("INSERT INTO templates(name,body) VALUES($1,$2)",[data.name,data.body]);
        break;
      }
      case "template-delete": {
        const {id} = z.object({id:z.uuid()}).parse(body);
        await db.query("DELETE FROM templates WHERE id=$1",[id]);
        break;
      }
      case "preview": return json(await preview(draftSchema.parse(body)));
      case "campaign-cancel": {
        const {id} = z.object({id:z.uuid()}).parse(body);
        return transaction(async client => {
          const {rows:[campaign]} = await client.query(
            "SELECT cancelled_at FROM campaigns WHERE id=$1 AND report_reset_at IS NULL FOR UPDATE",[id]);
          if (!campaign) return fail("Kampanye tidak ditemukan.",404);
          if (campaign.cancelled_at) return json({cancelled:0});
          const result = await client.query(`UPDATE messages SET status='cancelled',error='Kampanye dibatalkan oleh admin.'
            WHERE campaign_id=$1 AND status='queued'`,[id]);
          if (result.rowCount) await client.query("UPDATE campaigns SET cancelled_at=now() WHERE id=$1",[id]);
          return json({cancelled:result.rowCount});
        });
      }
      case "campaign": {
        const data = draftSchema.parse(body);
        const date = data.schedule ? jakartaSchedule(data.schedule) : null;
        if (data.schedule && !date) return fail("Masukkan waktu jadwal yang valid.");
        const existing = await db.query("SELECT id FROM campaigns WHERE admin_id=$1 AND request_id=$2",[admin.id,data.requestId]);
        if (existing.rowCount) return json({id:existing.rows[0].id});
        if (date && date <= new Date()) return fail("Jadwal harus setelah waktu sekarang (WIB).");
        try { return json({id:await createCampaign(admin.id,data,date)}); }
        catch (error) {
          if (error instanceof Error && error.message.startsWith("Pilih penerima")) return fail(error.message);
          throw error;
        }
      }
      case "reply": {
        const data = z.object({phone:phoneSchema,body:z.string().trim().min(1).max(4000),requestId:z.uuid()}).parse(body);
        const result = await db.query(`INSERT INTO messages(phone,direction,body,status,admin_id,request_id)
          SELECT $1,'out',$2,'queued',$3,$4 WHERE EXISTS(SELECT 1 FROM messages WHERE phone=$1
            AND (direction='in' OR status IN ('sent','delivered','read')))
          ON CONFLICT(admin_id,request_id) DO NOTHING RETURNING id`,[data.phone,data.body,admin.id,data.requestId]);
        if (!result.rowCount && !(await db.query("SELECT 1 FROM messages WHERE admin_id=$1 AND request_id=$2",[admin.id,data.requestId])).rowCount)
          return fail("Balasan tersedia setelah ada pesan masuk atau pesan yang sudah terkirim.");
        break;
      }
      case "seen": {
        const {phone,ids} = z.object({phone:phoneSchema,ids:z.array(z.uuid()).max(100)}).parse(body);
        await db.query("UPDATE messages SET seen=true WHERE phone=$1 AND id=ANY($2::uuid[]) AND direction='in' AND NOT seen",[phone,ids]);
        break;
      }
      default: return fail("Halaman tidak ditemukan.",404);
    }
    return json({ok:true});
  } catch (error) {
    if (error instanceof z.ZodError) return fail("Periksa kembali isian dan format nomor.");
    console.error("Gagal memproses permintaan", action, error instanceof Error ? error.name : "");
    return fail("Permintaan belum bisa diproses. Coba lagi.",500);
  }
}
