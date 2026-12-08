import { randomInt } from "node:crypto";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { parse } from "csv-parse/sync";

export function normalizePhone(raw: string) {
  const compact = raw.trim().replace(/[ ().-]/g, "");
  if (!/^\+?\d{7,15}$/.test(compact)) return null;
  const international = compact.startsWith("+") || compact.startsWith("0") ? compact : "+" + compact;
  const phone = parsePhoneNumberFromString(international, { defaultCountry: "ID", extract: false });
  return phone?.isValid() ? phone.number : null;
}

export function parseContacts(csv: string) {
  const rows = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true, info: true, columns: false }) as unknown as { record: string[]; info: { lines: number } }[];
  const headers = rows.shift()?.record.map(value => value.trim().toLowerCase()) ?? [];
  const phone = headers.indexOf("nomor");
  const name = headers.indexOf("nama");
  if (phone < 0 || name < 0) throw new Error("CSV wajib punya kolom nama dan nomor.");
  return rows.map(({record, info}) => ({
    line: info.lines, phone: normalizePhone(record[phone] ?? ""),
    name: (record[name] ?? "").trim(), correctColumns: record.length === headers.length,
  }));
}

export function finalMessage(templates: {name: string; body: string}[], contact: {name: string; phone: string}, random: boolean) {
  const template = templates[random ? randomInt(templates.length) : 0];
  return { name: template.name, body: template.body.replace(/\{\{(nama|nomor)\}\}/g, (_, key) => key === "nama" ? contact.name : contact.phone) };
}

export function jakartaSchedule(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value + ":00+07:00");
  if (!Number.isFinite(date.getTime()) || new Date(date.getTime() + 25200000).toISOString().slice(0,16) !== value) return null;
  return date;
}

export { labels } from "./labels";
