import { db } from "../lib/db";
import { hashPassword } from "../lib/security";

async function setup() {
  const id = process.env.ADMIN_ID?.toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!id || !/^[a-z0-9_.-]{3,64}$/.test(id) || !password || password.length < 12 || password.length > 128) {
    throw new Error("Isi ADMIN_ID (3–64 karakter) dan ADMIN_PASSWORD (12–128 karakter).");
  }
  const result = await db.query("INSERT INTO admins(id,password) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, await hashPassword(password)]);
  console.log(result.rowCount ? "Admin dibuat." : "ID admin sudah ada.");
}
setup().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.end());
