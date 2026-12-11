import { requireUser, ok, err, safeRelPath, assertName } from "./lib/auth.mjs";
import { listDir, ensureFolder, pathExists, moveTree, deleteTree, keyOf, FOLDER_MARKER } from "./lib/fs.mjs";

export default async (req) => {
  const s = await requireUser(req);
  if (!s) return err("未登录", 401);
  const url = new URL(req.url);
  const folder = safeRelPath(url.searchParams.get("path") || "");

  try {
    if (req.method === "GET") {
      const data = await listDir(s.userId, folder);
      return ok({ path: folder, ...data });
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || "").trim();
      const bad = assertName(name);
      if (bad) return err(bad);
      const target = keyOf(folder, name);
      if (await pathExists(s.userId, target)) return err("同名文件或文件夹已存在", 409);
      await ensureFolder(s.userId, target);
      return ok({ path: target });
    }

    if (req.method === "PATCH") {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name || "").trim();
      const bad = assertName(name);
      if (bad) return err(bad);
      if (!folder) return err("不能重命名根目录");
      const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
      const target = keyOf(parent, name);
      if (target !== folder && (await pathExists(s.userId, target))) return err("目标名称已存在", 409);
      if (target !== folder) await moveTree(s.userId, folder, target);
      return ok({ path: target });
    }

    if (req.method === "DELETE") {
      if (!folder) return err("不能删除根目录");
      await deleteTree(s.userId, folder);
      return ok();
    }

    return err("方法不允许", 405);
  } catch (e) {
    return err(e.message || "服务器错误", 500);
  }
};
