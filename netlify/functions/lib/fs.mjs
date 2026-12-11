import { userStore } from "./auth.mjs";

export const FOLDER_MARKER = ".folder";

export function keyOf(folderPath = "", name = "") {
  const p = String(folderPath).replace(/^\/+|\/+$/g, "");
  const n = String(name).replace(/^\/+|\/+$/g, "");
  return p ? `${p}/${n}` : n;
}

export async function listDir(userId, folderPath = "") {
  const store = userStore(userId);
  const prefix = folderPath ? `${folderPath}/` : "";
  const { blobs } = await store.list({ prefix });
  const folders = new Map();
  const files = [];
  for (const b of blobs) {
    const rel = b.key.slice(prefix.length);
    if (!rel) continue;
    const parts = rel.split("/");
    if (parts.length > 1) {
      const fname = parts[0];
      if (!folders.has(fname)) {
        folders.set(fname, { name: fname, path: keyOf(folderPath, fname), type: "folder", children: 0, files: 0 });
      }
      if (parts.length === 2 && parts[1] === FOLDER_MARKER) {
        // 占位对象，仅用于空文件夹
      } else if (parts.length === 2) {
        folders.get(fname).files++;
      }
    } else {
      if (rel === FOLDER_MARKER) continue;
      const meta = (await store.getMetadata(b.key)) || {};
      files.push({
        name: rel,
        path: keyOf(folderPath, rel),
        type: "file",
        size: Number(meta.size || 0),
        contentType: meta.contentType || "application/octet-stream",
        tags: meta.tags ? String(meta.tags).split(",").filter(Boolean) : [],
        updatedAt: meta.updatedAt || null,
      });
    }
  }
  for (const f of folders.values()) {
    f.children = (await store.list({ prefix: f.path + "/" })).blobs.length - 1;
  }
  return { folders: [...folders.values()], files };
}

export async function ensureFolder(userId, folderPath) {
  const store = userStore(userId);
  const marker = keyOf(folderPath, FOLDER_MARKER);
  const exist = await store.get(marker);
  if (!exist) await store.set(marker, "", { metadata: { kind: "folder", createdAt: new Date().toISOString() } });
}

export async function pathExists(userId, path) {
  const store = userStore(userId);
  const hit = await store.get(path);
  if (hit !== null) return true;
  const sub = await store.list({ prefix: path.endsWith("/") ? path : path + "/" });
  return sub.blobs.length > 0;
}

/** 整棵子树搬移/复制：from/to 均为文件夹或文件的完整 key */
export async function moveTree(userId, from, to, { copy = false } = {}) {
  const store = userStore(userId);
  const srcPrefix = from.endsWith("/") ? from : from + "/";
  const { blobs } = await store.list({ prefix: srcPrefix });
  for (const b of blobs) {
    const target = to + b.key.slice(from.length);
    const entry = await store.getWithMetadata(b.key);
    if (entry && entry.data !== null) {
      await store.set(target, entry.data, { metadata: entry.metadata || {} });
    } else {
      await store.set(target, "", { metadata: { kind: "folder" } });
    }
    if (!copy) await store.delete(b.key);
  }
  if (!copy) await store.delete(from);
}

export async function deleteTree(userId, path) {
  const store = userStore(userId);
  const prefix = path.endsWith("/") ? path : path + "/";
  const { blobs } = await store.list({ prefix });
  for (const b of blobs) await store.delete(b.key);
  await store.delete(path);
}

export async function accountSize(userId) {
  const store = userStore(userId);
  const { blobs } = await store.list();
  let n = 0;
  for (const b of blobs) {
    const m = await store.getMetadata(b.key);
    n += Number(m?.size || 0);
  }
  return n;
}
