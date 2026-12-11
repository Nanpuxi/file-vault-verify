import { requireUser, userStore, err, safeRelPath } from "./lib/auth.mjs";

export default async (req) => {
  const s = await requireUser(req);
  if (!s) return err("未登录", 401);
  const key = safeRelPath(new URL(req.url).searchParams.get("key") || "");
  if (!key) return err("缺少 key");

  const store = userStore(s.userId); // 只能用自己 store 的 key，天然防越权
  const entry = await store.getWithMetadata(key);
  if (!entry || entry.data === null) return err("文件不存在", 404);

  const meta = entry.metadata || {};
  const size = Number(meta.size || entry.data.length || 0);
  const type = meta.contentType || "application/octet-stream";
  const headers = {
    "content-type": type,
    "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(key.split("/").pop())}`,
    "cache-control": "private, max-age=60",
  };

  const range = req.headers.get("range");
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      const slice = entry.data.slice(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(slice.length), "accept-ranges": "bytes" },
      });
    }
  }
  return new Response(entry.data, { status: 200, headers: { ...headers, "content-length": String(size), "accept-ranges": "bytes" } });
};
