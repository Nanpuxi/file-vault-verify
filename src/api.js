const TOKEN_KEY = "vault_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY) || "";
export const setToken = (t) => t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);

async function req(path, { method = "GET", body, headers = {}, raw, query } = {}) {
  const url = new URL(path, window.location.origin);
  if (query) Object.entries(query).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v); });
  const h = { ...headers };
  const t = getToken();
  if (t) h["x-vault-token"] = t;
  if (body !== undefined && !(body instanceof FormData) && !(body instanceof ArrayBuffer) && !headers["content-type"]) {
    h["content-type"] = "application/json";
  }
  const res = await fetch(url.pathname + url.search, {
    method,
    headers: h,
    body: body instanceof FormData || body instanceof ArrayBuffer || typeof body === "string" ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) return res;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const e = new Error((data && data.error && data.message) || (data && data.error) || `请求失败 (${res.status})`);
    if (!e.message && data?.ok === false) e.message = data.error || `请求失败 (${res.status})`;
    e.status = res.status;
    e.payload = data;
    throw e;
  }
  return data;
}

export const api = {
  sendCode: (email) =>
    req("/api/auth", { method: "POST", query: { action: "send-code" }, body: { email: String(email || "").trim() } }),
  register: (email, password, code) => req("/api/auth", { method: "POST", query: { action: "register" }, body: { email: String(email || "").trim(), password, code: String(code || "").trim() } }),
  login: (email, password) => req("/api/auth", { method: "POST", query: { action: "login" }, body: { email: String(email || "").trim(), password } }),
  logout: () => req("/api/auth", { method: "POST", query: { action: "logout" }, body: {} }),
  me: () => req("/api/auth?action=me"),
  listFolders: (path) => req("/api/folders", { query: { path } }),
  createFolder: (path, name) => req("/api/folders", { method: "POST", query: { path }, body: { name } }),
  renameFolder: (path, name) => req("/api/folders", { method: "PATCH", query: { path }, body: { name } }),
  deleteFolder: (path) => req("/api/folders", { method: "DELETE", query: { path } }),
  listFiles: (q) => req("/api/files", { query: q }),
  upload: (folder, file, tags) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("tags", tags.join(","));
    return req("/api/files", { method: "POST", query: { path: folder }, body: fd });
  },
  patchFile: (from, body) => req("/api/files", { method: "PATCH", body: { from, ...body } }),
  deleteFile: (key) => req("/api/files", { method: "DELETE", query: { key } }),
  downloadUrl: (key) => {
    const u = new URL("/api/download", window.location.origin);
    u.searchParams.set("key", key);
    const t = getToken();
    if (t) u.searchParams.set("token", t); // <img>/<video> 无法自定义请求头，用 token 参数
    return u.pathname + u.search;
  },
};