import { requireUser, ok, err, safeRelPath, assertName, userStore } from "./lib/auth.mjs";
import { listDir, ensureFolder, pathExists, moveTree, deleteTree, keyOf } from "./lib/fs.mjs";

const MAX = 4.5 * 1024 * 1024; // Function 缓冲上限 ~6MB，base64 后约 4.5MB

export default async (req) => {
  const s = await requireUser(req);
  if (!s) return err("未登录", 401);
  const url = new URL(req.url);

  try {
    // ---------- 列表（支持 ?tag= 与 ?q= 过滤） ----------
    if (req.method === "GET") {
      const folder = safeRelPath(url.searchParams.get("path") || "");
      const tag = url.searchParams.get("tag") || "";
      const q = url.searchParams.get("q") || "";
      const data = await listDir(s.userId, folder);
      let files = data.files;
      if (tag) files = files.filter((f) => f.tags.includes(tag));
      if (q) files = files.filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
      return ok({ path: folder, folders: data.folders, files });
    }

    // ---------- 上传：multipart 或原始 body ----------
    if (req.method === "POST") {
      const folder = safeRelPath(url.searchParams.get("path") || "");
      let name = "", buffer = null, contentType = "application/octet-stream", tags = [];
      const ctype = req.headers.get("content-type") || "";

      if (ctype.includes("multipart/form-data")) {
        const form = await req.formData();
        const file = form.get("file");
        if (!file || typeof file === "string") return err("缺少文件");
        name = String(form.get("name") || file.name || "").trim();
        if (form.get("folder")) {
          const f = safeRelPath(String(form.get("folder")));
          if (f && f !== folder) return err("folder 与 path 不一致");
        }
        tags = String(form.get("tags") || "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
        buffer = Buffer.from(await file.arrayBuffer());
        contentType = file.type || contentType;
      } else {
        name = String(url.searchParams.get("name") || "").trim();
        tags = String(url.searchParams.get("tags") || "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
        buffer = Buffer.from(await req.arrayBuffer());
        if (ctype && !ctype.includes("application/x-www-form-urlencoded")) contentType = ctype;
      }

      const bad = assertName(name);
      if (bad) return err(bad);
      if (!buffer || buffer.length === 0) return err("文件内容为空");
      if (buffer.length > MAX) {
        return json({ ok: false, error: "PAYLOAD_TOO_LARGE", message: "单文件不能超过 4.5MB（Netlify Functions 请求体上限）" }, 413);
      }
      if (folder) await ensureFolder(s.userId, folder);
      const key = keyOf(folder, name);
      if (await pathExists(s.userId, key)) return err("同名文件已存在，请先删除或改名", 409);
      const quota = Number(s.user?.quota || 0);
      if (quota) {
        const { accountSize } = await import("./lib/fs.mjs");
        if ((await accountSize(s.userId)) + buffer.length > quota) return err("空间已满（512MB），请先删除部分文件", 413);
      }

      const store = userStore(s.userId);
      await store.set(key, buffer, {
        metadata: { size: String(buffer.length), contentType, tags: tags.join(","), uploadedAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      });
      return ok({ key, size: buffer.length });
    }

    // ---------- 改名 / 移动 / 打标签 ----------
    if (req.method === "PATCH") {
      const body = await req.json().catch(() => ({}));
      const from = safeRelPath(body.from || "");
      if (!from) return err("缺少 from");
      const name = String(body.name || "").trim();
      const bad = assertName(name);
      if (bad) return err(bad);
      const toFolder = safeRelPath(body.folder ?? "");
      const to = keyOf(toFolder, name);
      if (to !== from && (await pathExists(s.userId, to))) return err("目标位置已有同名文件", 409);
      if (to !== from) await moveTree(s.userId, from, to);
      if (Array.isArray(body.tags)) {
        const store = userStore(s.userId);
        const entry = await store.getWithMetadata(to);
        if (entry && entry.data !== null) {
          await store.set(to, entry.data, { metadata: { ...(entry.metadata || {}), tags: body.tags.join(",") } });
        }
      }
      return ok({ path: to });
    }

    // ---------- 删除 ----------
    if (req.method === "DELETE") {
      const key = safeRelPath(url.searchParams.get("key") || "");
      if (!key) return err("缺少 key");
      await deleteTree(s.userId, key);
      return ok();
    }

    return err("方法不允许", 405);
  } catch (e) {
    if (/PayloadTooLarge|payload too large|413/i.test(e.message || "")) {
      return json({ ok: false, error: "PAYLOAD_TOO_LARGE", message: "单文件不能超过 4.5MB" }, 413);
    }
    return err(e.message || "服务器错误", 500);
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
