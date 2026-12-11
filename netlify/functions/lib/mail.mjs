import { randomInt, randomBytes } from "node:crypto";
import { metaStore, json, ok, err } from "./auth.mjs";

export const CODE_TTL = 10 * 60 * 1000;      // 验证码 10 分钟有效
export const RESEND_AFTER = 60 * 1000;       // 同邮箱 60 秒只能发一次
export const MAX_PER_DAY = 10;               // 同邮箱每天最多 10 次
export const MAX_FAILS = 5;                  // 最多错 5 次

const clean = (e) => String(e || "").trim().toLowerCase();
export const codeKey = (email) => `vcode:${clean(email)}`;

/** 生成 6 位数字验证码并落库（覆盖旧码） */
export async function issueCode(email) {
  const code = String(randomInt(100000, 1000000));
  await metaStore().set(codeKey(email), {
    email: clean(email), code, at: Date.now(), fails: 0, used: false,
  }, { metadata: { kind: "vcode" } });
  return code;
}

/**
 * 发信：配了 RESEND_API_KEY 就真发，否则进入开发模式（不发送，验证码回显）
 * @returns {{mode:"live"|"dev", messageId?:string}}
 */
export async function sendCode(email, code) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || "File Vault <onboarding@resend.dev>";
  const subject = `【File Vault】你的注册验证码 ${code}`;
  const html = `
    <div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:420px;margin:0 auto;padding:24px">
      <h2 style="margin:0 0 12px">📦 File Vault 注册验证</h2>
      <p style="color:#444">你的验证码是：</p>
      <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0">${code}</p>
      <p style="color:#666;font-size:13px">10 分钟内有效。若不是你本人操作，请忽略此邮件。</p>
    </div>`;
  const text = `你的 File Vault 注册验证码是：${code}（10 分钟内有效）`;

  if (!apiKey) return { mode: "dev" };

  const { Resend } = await import("resend");
  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({ from, to: clean(email), subject, html, text });
  if (error) throw new Error(`发信失败：${error.message || "未知错误"}`);
  return { mode: "live", messageId: data?.id };
}

/** 校验验证码：过期/超次/错误都给明确原因；成功即删除，不可复用 */
export async function consumeCode(email, input) {
  const rec = await metaStore().get(codeKey(email), { type: "json" });
  if (!rec) return { ok: false, status: 400, message: "验证码不存在或已过期，请重新获取" };
  if (rec.used) return { ok: false, status: 400, message: "验证码已使用，请重新获取" };
  if (Date.now() - rec.at > CODE_TTL) { await metaStore().delete(codeKey(email)); return { ok: false, status: 400, message: "验证码已过期，请重新获取" }; }
  if (rec.fails >= MAX_FAILS) { await metaStore().delete(codeKey(email)); return { ok: false, status: 429, message: "错误次数过多，请重新获取验证码" }; }
  if (String(input || "").trim() !== rec.code) {
    await metaStore().set(codeKey(email), { ...rec, fails: rec.fails + 1 });
    return { ok: false, status: 401, message: `验证码错误，还可试 ${MAX_FAILS - rec.fails - 1} 次` };
  }
  await metaStore().delete(codeKey(email));
  return { ok: true };
}

/** 限流检查：60 秒间隔 + 每天上限 */
export async function assertCanSend(email) {
  const rec = await metaStore().get(codeKey(email), { type: "json" });
  if (rec && Date.now() - rec.at < RESEND_AFTER) {
    const wait = Math.ceil((RESEND_AFTER - (Date.now() - rec.at)) / 1000);
    throw Object.assign(new Error(`请 ${wait} 秒后再试`), { status: 429 });
  }
  if (rec && rec.dayCount && rec.dayAt && Date.now() - rec.dayAt < 864e5 && rec.dayCount >= MAX_PER_DAY) {
    throw Object.assign(new Error("今日获取次数已达上限，请明天再试"), { status: 429 });
  }
}
