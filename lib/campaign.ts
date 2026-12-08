import type { PoolClient } from "pg";
import { db, transaction } from "./db";
import { finalMessage } from "./domain";

export type Draft = { name: string; phones: string[]; templateIds: string[]; random: boolean; deliveryMode?: "sequential" | "parallel"; requestId: string };
async function getSelections(client: PoolClient | typeof db, draft: Draft) {
  const contacts = await client.query<{name:string;phone:string}>(`SELECT name,phone FROM contacts
    WHERE phone=ANY($1) AND deleted_at IS NULL AND consent_at IS NOT NULL AND opted_out_at IS NULL ORDER BY phone`, [draft.phones]);
  const templates = await client.query<{name:string;body:string}>(`SELECT name,body FROM templates
    WHERE id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[],id)`, [draft.templateIds]);
  return { contacts: contacts.rows, templates: templates.rows };
}

export async function preview(draft: Draft) {
  const {contacts, templates} = await getSelections(db, draft);
  return { count: contacts.length, examples: contacts.length ? templates.map(template => finalMessage([template], contacts[0], false)) : [] };
}

export function createCampaign(admin: string, draft: Draft, date: Date | null) {
  return transaction(async client => {
    const inserted = await client.query(`INSERT INTO campaigns(name,scheduled_at,admin_id,request_id,delivery_mode)
      VALUES($1,COALESCE($2,now()),$3,$4,$5) ON CONFLICT(admin_id,request_id) DO NOTHING RETURNING id`, [draft.name,date,admin,draft.requestId,draft.deliveryMode ?? "sequential"]);
    if (!inserted.rowCount) {
      const existing = await client.query("SELECT id FROM campaigns WHERE admin_id=$1 AND request_id=$2", [admin,draft.requestId]);
      return existing.rows[0].id as string;
    }
    const id = inserted.rows[0].id as string;
    const {contacts, templates} = await getSelections(client,draft);
    if (!contacts.length || !templates.length || templates.length !== new Set(draft.templateIds).size) throw new Error("Pilih penerima yang setuju dan template yang masih tersedia.");
    const messages = contacts.map(contact => ({
      phone: contact.phone, recipient: contact.name, ...finalMessage(templates,contact,draft.random)
    }));
    await client.query(`INSERT INTO messages(phone,direction,campaign_id,template_name,recipient_name,body,status)
      SELECT phone,'out',$1,name,recipient,body,'queued' FROM jsonb_to_recordset($2::jsonb)
      AS x(phone text,name text,recipient text,body text)`, [id,JSON.stringify(messages)]);
    return id;
  });
}
