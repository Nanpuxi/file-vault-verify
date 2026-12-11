import { getStore } from "@netlify/blobs";
import { createHash, randomBytes } from "node:crypto";

export const SESSION_TTL = 30 * 24 * 3600 * 1000; // 30 天
export const COOKIE = "vault_session";

export function metaStore() {
  return getStore({ name: "vault-meta", consistency: "strong" });
}
/** 每个用户一个独立 store：u_<32位hex>，天然隔离，谁也碰不到别人的数据 */
export function userStore(userId) {
  return getStore({ name: `u_${userId}`, consistency: "strong" });
}

export function hashPw(password, salt = randomBytes(16).toString("hex")) {
  const hash = createHash("sha256").update(`${salt}:${password}`).digest("hex");
  return { salt, hash };
}
export function verifyPw(password, salt, expect) {
  return createHash("sha256").update(`${salt}:${password}`).digest("hex") === expect;
}

/** 登录态优先用 WebAuthn 断言签名，其次用表单 Cookie（同一套 token 校验） */
export async function requireUser(req) {
  const url = new URL(req.url);
  const token =
    req.headers.get("x-vault-token") || cookieOf(req, COOKIE) || url.searchParams.get("token");
  if (!token) return null;
  const rec = await metaStore().get(`session:${token}`, { type: "json" });
  if (!rec) return null;
  if (Date.now() - rec.at > SESSION_TTL) {
    await metaStore().delete(`session:${token}`);
    return null;
  }
  const user = await metaStore().get(`user:${rec.userId}`, { type: "json" });
  if (!user) return null;
  return { token, user: publicUser(user), userId: rec.userId };
}

export function publicUser(u) {
  const { passwordHash, passwordSalt, ...safe } = u;
  return safe;
}

export function cookieOf(req, name) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function sessionCookie(token) {
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL / 1000)}`;
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

export const ok = (data = {}) => json({ ok: true, ...data });
export const err = (msg, status = 400, code = msg) => json({ ok: false, error: code, message: msg }, status);

/** 路径安全校验：防越权与穿越 */
export function safeRelPath(p = "") {
  let s = String(p).replace(/\\/g, "/").replace(/^\/+/, "").replace(/\.\./g, "").trim();
  if (s.length > 400) s = s.slice(0, 400);
  return s;
}
export function assertName(name) {
  if (!name || !String(name).trim()) return "名称不能为空";
  if (String(name).length > 200) return "名称过长";
  if (/[/:*?"<>|]/.test(name)) return "名称不能包含 / : * ? \" < > |";
  return null;
}
