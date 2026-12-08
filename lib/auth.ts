import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { db, transaction } from "./db";
import { digest, hashPassword, verifyPassword } from "./security";
export const cookieName = "panel_session";

export async function adminSession() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const result = await db.query("SELECT a.id,a.theme,s.token FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token=$1 AND s.expires_at>now()", [digest(token)]);
  return (result.rows[0] as { id: string; theme: string; token: string } | undefined) ?? null;
}

export async function login(id: string, password: string, ip: string) {
  const limits = await transaction(async client => {
    await client.query("DELETE FROM login_limits WHERE until_at<now()");
    const counts = [];
    for (const bucket of ["id:" + id, "ip:" + ip]) {
      const result = await client.query(`INSERT INTO login_limits VALUES ($1,1,now()+interval '15 minutes')
        ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN login_limits.until_at<=now() THEN 1 ELSE LEAST(login_limits.attempts+1,10000) END,
        until_at=CASE WHEN login_limits.until_at<=now() THEN now()+interval '15 minutes' ELSE login_limits.until_at END RETURNING attempts`, [bucket]);
      counts.push(result.rows[0].attempts as number);
    }
    return counts;
  });
  if (limits[0] > 8 || limits[1] > 35) return "limited";
  const { rows } = await db.query("SELECT password FROM admins WHERE id=$1", [id]);
  if (!await verifyPassword(password, rows[0]?.password)) return "invalid";
  const token = randomBytes(32).toString("hex");
  const result = await transaction(async client => {
    const current = await client.query("SELECT password FROM admins WHERE id=$1 FOR UPDATE", [id]);
    if (current.rows[0]?.password !== rows[0].password) return false;
    await client.query("DELETE FROM login_limits WHERE bucket=$1", ["id:" + id]);
    await client.query("DELETE FROM sessions WHERE expires_at<=now()");
    await client.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '12 hours')", [digest(token), id]);
    return true;
  });
  if (!result) return "invalid";
  (await cookies()).set(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production" && process.env.ALLOW_INSECURE_COOKIE !== "1", sameSite: "lax", path: "/", maxAge: 43200 });
  return "ok";
}

export async function logout(token: string) {
  await db.query("DELETE FROM sessions WHERE token=$1", [token]);
  (await cookies()).delete(cookieName);
}

export async function changePassword(id: string, current: string, next: string) {
  return transaction(async client => {
    const { rows } = await client.query("SELECT password FROM admins WHERE id=$1 FOR UPDATE", [id]);
    if (!await verifyPassword(current, rows[0]?.password)) return false;
    await client.query("UPDATE admins SET password=$2 WHERE id=$1", [id, await hashPassword(next)]);
    await client.query("DELETE FROM sessions WHERE admin_id=$1", [id]);
    (await cookies()).delete(cookieName);
    return true;
  });
}
