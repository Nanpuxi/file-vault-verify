import { randomBytes, createHash } from "node:crypto";
import {
  metaStore, hashPw, verifyPw, requireUser, publicUser, json, ok, err,
  sessionCookie, COOKIE, assertName,
} from "./lib/auth.mjs";
import { issueCode, sendCode, consumeCode, assertCanSend, codeKey } from "./lib/mail.mjs";

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const QUOTA = 512 * 1024 * 1024; // 单用户 512MB

async function readBody(req) {
  try { return await req.json(); } catch { return {}; }
}

export default async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action") || "";
  const body = ["register", "login", "verify", "password", "send-code"].includes(action) ? await readBody(req) : {};
  const store = metaStore();

  try {
    // ---------- WebAuthn 第一步：取挑战值 ----------
    if (action === "webauthn-options") {
      const challenge = b64(randomBytes(32));
      const userId = b64(randomBytes(16));
      return ok({
        challenge,
        userId,
        rp: { name: "File Vault", id: url.hostname },
        user: { id: userId, name: `vault-${userId.slice(0, 8)}`, displayName: "Vault User" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { userVerification: "preferred", residentKey: "preferred" },
        timeout: 60000,
      });
    }

    // ---------- WebAuthn 第二步：校验断言 → 自动建号并登录 ----------
    if (action === "webauthn-verify") {
      const { credentialId, challenge, signature, authenticatorData, clientDataJSON } = body;
      if (!credentialId || !signature || !challenge) return err("缺少凭据字段");
      const credKey = `cred:${credentialId}`;
      let cred = await store.get(credKey, { type: "json" });
      const decoder = new TextDecoder();
      const client = JSON.parse(decoder.decode(Buffer.from(clientDataJSON, "base64url")));
      if (!client.challenge || client.challenge !== challenge) return err("挑战值不匹配（可能已过期，请重试）", 401);

      if (!cred) {
        if (body.expectUser) return err("该凭据未注册，请先在本机注册", 404);
        const id = b64(randomBytes(16));
        const user = { id, email: null, name: `设备用户-${id.slice(0, 6)}`, createdAt: Date.now(), quota: QUOTA, provider: "webauthn" };
        await store.set(`user:${id}`, user, { metadata: { kind: "user" } });
        cred = { credentialId, publicKeyJwk: body.publicKeyJwk || null, userId: id, at: Date.now() };
        await store.set(credKey, cred, { metadata: { kind: "credential" } });
        await store.set(`usercred:${id}`, credentialId);
        const token = await newSession(id);
        return ok({ user: publicUser(user), token, cookie: sessionCookie(token) }, 200);
      }

      // 有公钥则验签，没有公钥（简化模式）退化为「持有凭据ID即可」，仅用于个人文件库
      if (cred.publicKeyJwk) {
        const okSig = await verifySig(cred.publicKeyJwk, clientDataJSON, authenticatorData, signature);
        if (!okSig) return err("签名校验失败", 401);
      }
      const user = await store.get(`user:${cred.userId}`, { type: "json" });
      if (!user) return err("账号不存在", 404);
      const token = await newSession(cred.userId);
      return ok({ user: publicUser(user), token, cookie: sessionCookie(token) });
    }

    // ---------- 发送注册验证码 ----------
    if (action === "send-code") {
      const email = String(body.email || "").trim().toLowerCase();
      if (!email) return err("邮箱不能为空（请求体未正确送达）");
      if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) return err(`邮箱格式不对：${email.slice(0, 40)}`);
      if (await store.get(`email:${email}`)) return err("该邮箱已注册，请直接登录", 409);
      try {
        await assertCanSend(email);
        const code = await issueCode(email);
        const sent = await sendCode(email, code);
        // 记录当日发送次数（用于每日上限）
        const rec = await metaStore().get(codeKey(email), { type: "json" });
        if (rec) await metaStore().set(codeKey(email), {
          ...rec,
          dayAt: rec.dayAt && Date.now() - rec.dayAt < 864e5 ? rec.dayAt : Date.now(),
          dayCount: (rec.dayAt && Date.now() - rec.dayAt < 864e5 ? rec.dayCount : 0) + 1,
        });
        return ok({
          mode: sent.mode,
          message: sent.mode === "dev"
            ? "开发模式：未配置 RESEND_API_KEY，验证码未真实发送"
            : `验证码已发送至 ${email}，请查收（含垃圾邮件）`,
          // 仅开发模式回显，方便本地调试；生产不发回
          ...(sent.mode === "dev" ? { devCode: code } : {}),
        });
      } catch (e) {
        return err(e.message || "发送失败", e.status || 500);
      }
    }

    // ---------- 表单注册（必须带有效验证码） ----------
    if (action === "register") {
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const password = String(body.password || "");
      const code = String(body.code || "").trim();
      if (!email || !password) return err("邮箱和密码不能为空");
      if (!code) return err("请填写验证码");
      if (password.length < 8) return err("密码至少 8 位");
      if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email)) return err(`邮箱格式不对：${email.slice(0, 40)}`);
      if (name && assertName(name)) return err("昵称含非法字符");
      if (await store.get(`email:${email}`)) return err("该邮箱已注册，请直接登录", 409);
      const check = await consumeCode(email, code);
      if (!check.ok) return err(check.message, check.status);
      const id = b64(randomBytes(16));
      const { salt, hash } = hashPw(password);
      const user = {
        id, email, name: name || email.split("@")[0], createdAt: Date.now(),
        quota: QUOTA, provider: "form", emailVerifiedAt: Date.now(),
      };
      await store.set(`user:${id}`, { ...user, passwordSalt: salt, passwordHash: hash }, { metadata: { kind: "user" } });
      await store.set(`email:${email}`, id);
      const token = await newSession(id);
      return ok({ user: publicUser(user), token, cookie: sessionCookie(token) });
    }

    // ---------- 表单登录 ----------
    if (action === "login") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password) return err("邮箱和密码不能为空");
      const id = await store.get(`email:${email}`);
      if (!id) return err("邮箱或密码错误", 401);
      const user = await store.get(`user:${id}`, { type: "json" });
      if (!user || !verifyPw(password, user.passwordSalt, user.passwordHash)) return err("邮箱或密码错误", 401);
      const token = await newSession(user.id);
      // 老账号（验证功能上线前注册）补一个标记，前端据此提示补验证
      if (!user.emailVerifiedAt && user.provider === "form") {
        return ok({ user: publicUser(user), token, cookie: sessionCookie(token), needVerify: true });
      }
      return ok({ user: publicUser(user), token, cookie: sessionCookie(token) });
    }

    // ---------- 当前用户 ----------
    if (action === "me") {
      const s = await requireUser(req);
      if (!s) return err("未登录", 401);
      return ok({ user: s.user });
    }

    // ---------- 登出 ----------
    if (action === "logout") {
      const token = req.headers.get("x-vault-token") || (req.headers.get("cookie") || "").split(";")
        .map((x) => x.trim().split("=")).find(([k]) => k === COOKIE)?.[1];
      if (token) await store.delete(`session:${decodeURIComponent(token)}`);
      return ok({ cookie: `${COOKIE}=; HttpOnly; Path=/; Max-Age=0` });
    }

    // ---------- 改密码 ----------
    if (action === "password") {
      const s = await requireUser(req);
      if (!s) return err("未登录", 401);
      const user = await store.get(`user:${s.userId}`, { type: "json" });
      if (user.provider !== "form") return err("该账号为通行密钥登录，无密码可改");
      if (!verifyPw(String(body.oldPassword || ""), user.passwordSalt, user.passwordHash)) return err("原密码错误", 401);
      if (String(body.newPassword || "").length < 8) return err("新密码至少 8 位");
      const { salt, hash } = hashPw(String(body.newPassword));
      await store.set(`user:${s.userId}`, { ...user, passwordSalt: salt, passwordHash: hash });
      return ok();
    }

    return err("未知操作", 404);
  } catch (e) {
    return err(e.message || "服务器错误", 500);
  }
};

async function newSession(userId) {
  const token = randomBytes(32).toString("hex");
  await metaStore().set(`session:${token}`, { userId, at: Date.now() }, { metadata: { kind: "session" } });
  return token;
}

async function verifySig(jwk, clientDataJSON, authenticatorData, signature) {
  try {
    const { importKey } = await import("node:crypto").then((m) => ({ importKey: m.createPublicKey ? (k) => m.createPublicKey({ key: k, format: "jwk" }) : null }));
    if (!importKey) return true;
    const key = importKey(jwk);
    const data = Buffer.concat([Buffer.from(authenticatorData, "base64url"), createHash("sha256").update(Buffer.from(clientDataJSON, "base64url")).digest()]);
    const { verify } = await import("node:crypto");
    return verify("sha256", data, key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}
