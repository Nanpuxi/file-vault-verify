import { useEffect, useState, useCallback } from "react";
import { api, setToken, getToken } from "./api";

const fmtSize = (n) => {
  n = Number(n || 0);
  if (!n) return "-";
  const u = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(n) / Math.log(1024));
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + u[i];
};
const ICON = (name) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name) ? "🖼️"
  : /\.(mp4|webm|mov|mkv)$/i.test(name) ? "🎬" : /\.(mp3|wav|flac|m4a)$/i.test(name) ? "🎵"
  : /\.pdf$/i.test(name) ? "📕" : /\.(zip|rar|7z|tar|gz)$/i.test(name) ? "🗜️"
  : /\.(js|ts|py|go|java|c|cpp|html|css|json|md)$/i.test(name) ? "📄" : "📄";
const isImg = (n) => /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(n);
const isVid = (n) => /\.(mp4|webm|mov)$/i.test(n);

export default function App() {
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [code, setCode] = useState(""); const [cooldown, setCooldown] = useState(0);
  const [path, setPath] = useState("");
  const [folders, setFolders] = useState([]); const [files, setFiles] = useState([]);
  const [tags, setTags] = useState(""); const [q, setQ] = useState(""); const [tagFilter, setTagFilter] = useState("");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState(null); const [moveTarget, setMoveTarget] = useState(null);

  const parts = path ? path.split("/") : [];

  const refresh = useCallback(async (p = path) => {
    const [f, fileData] = await Promise.all([api.listFolders(p), api.listFiles({ path: p, tag: tagFilter, q })]);
    setFolders(f.folders || []); setFiles(fileData.files || []);
  }, [path, tagFilter, q]);

  useEffect(() => { if (getToken()) api.me().then((u) => setUser(u.user)).catch(() => setToken("")); }, []);
  useEffect(() => { if (user) refresh().catch((e) => { if (e.status === 401) { setToken(""); setUser(null); } else setMsg(e.message); }); }, [user, refresh]);

  // 倒计时
  useEffect(() => { if (cooldown <= 0) return; const t = setInterval(() => setCooldown((c) => c - 1), 1000); return () => clearInterval(t); }, [cooldown]);

  const sendCode = async () => {
    if (!/^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(email.trim())) return setMsg("请先填写正确的邮箱");
    if (authMode === "register" && password.length < 8) return setMsg("密码至少 8 位，再获取验证码");
    setBusy(true); setMsg("");
    try {
      const r = await api.sendCode(email.trim());
      setCooldown(60);
      setMsg(r.devCode ? `开发模式验证码：${r.devCode}` : (r.message || "验证码已发送"));
    } catch (e2) { setMsg(e2.message); } finally { setBusy(false); }
  };

  const auth = async (e) => {
    e.preventDefault(); setBusy(true); setMsg("");
    try {
      const r = authMode === "login"
        ? await api.login(email, password)
        : await api.register(email, password, code);
      setToken(r.token || "");
      if (r.cookie) document.cookie = r.cookie; // 让 <img>/<video> 走 cookie 鉴权
      setUser(r.user);
    } catch (e2) { setMsg(e2.message); } finally { setBusy(false); }
  };

  const upload = async (e) => {
    const picked = Array.from(e.target.files || []); e.target.value = "";
    for (const f of picked) {
      try { setMsg(`正在上传 ${f.name} …`); await api.upload(path, f, tags.split(/[,\s]+/).filter(Boolean)); }
      catch (e2) { setMsg(`${f.name}: ${e2.message}（单文件 ≤ 4.5MB）`); }
    }
    setMsg(""); refresh().catch(() => {});
  };

  const renameFolder = async () => {
    const name = prompt("新文件夹名", parts[parts.length - 1] || "");
    if (!name) return; try { await api.renameFolder(path, name); setPath(parts.slice(0, -1).join("/")); } catch (e) { setMsg(e.message); }
  };
  const delFolder = async () => {
    if (!confirm(`删除文件夹「${parts[parts.length - 1]}」及其全部内容？`)) return;
    try { await api.deleteFolder(path); setPath(parts.slice(0, -1).join("/")); } catch (e) { setMsg(e.message); }
  };

  if (!user) {
    return (
      <div className="wrap">
        <div className="card auth">
          <h1>📦 File Vault</h1>
          <p className="sub">多账号私有文件库 · 文件夹 · 标签</p>
          {authMode === "register" && <p className="hint">注册需邮箱验证：获取验证码后填入，10 分钟内有效</p>}
          <form onSubmit={auth}>
            <input type="email" placeholder="邮箱" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input type="password" placeholder="密码（注册至少 8 位）" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={authMode === "register" ? 8 : undefined} />
            {authMode === "register" && (
              <div className="codeRow">
                <input type="text" inputMode="numeric" maxLength={6} placeholder="6 位验证码" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required />
                <button type="button" className="ghost" onClick={sendCode} disabled={busy || cooldown > 0}>
                  {cooldown > 0 ? `${cooldown}s 后重发` : "获取验证码"}
                </button>
              </div>
            )}
            <button disabled={busy}>{busy ? "处理中…" : authMode === "login" ? "登录" : "注册"}</button>
          </form>
          <p className="switch" onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}>
            {authMode === "login" ? "没有账号？去注册" : "已有账号？去登录"}
          </p>
          {msg && <p className="msg">{msg}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="wrap">
      <header>
        <h1>📦 File Vault</h1>
        <div className="who">
          <span>{user.sessionMode === "cookie" ? "" : ""}{user.email}</span>
          <button onClick={async () => { try { await api.logout(); } catch {} setToken(""); setUser(null); }}>退出</button>
        </div>
      </header>

      <div className="toolbar">
        <div className="crumbs">
          <span onClick={() => setPath("")}>根目录</span>
          {parts.map((p, i) => <span key={i} onClick={() => setPath(parts.slice(0, i + 1).join("/"))}>{p}</span>)}
        </div>
        <div className="ops">
          <input placeholder="搜索文件名…" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="btn"><input type="file" multiple hidden onChange={upload} />＋ 上传</label>
          <button onClick={async () => { const n = prompt("新建文件夹名"); if (n) { try { await api.createFolder(path, n); refresh(); } catch (e) { setMsg(e.message); } } }}>＋ 文件夹</button>
          {path && <><button onClick={renameFolder}>重命名文件夹</button><button className="danger" onClick={delFolder}>删除文件夹</button></>}
          <button onClick={() => refresh()}>刷新</button>
        </div>
        <div className="tags">
          <input placeholder="上传标签（逗号或空格分隔，可选）" value={tags} onChange={(e) => setTags(e.target.value)} />
          <input placeholder="按标签筛选" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} />
        </div>
      </div>

      {msg && <p className="msg">{msg}</p>}

      <div className="list">
        <div className="head"><span>名称</span><span>大小</span><span>标签</span><span>操作</span></div>
        {folders.map((f) => (
          <div className="row" key={"d" + f.name} onDoubleClick={() => setPath(f.path)}>
            <span className="name" onClick={() => setPath(f.path)}>📁 {f.name}</span><span></span><span></span>
            <span className="act">
              <button onClick={async (e) => { e.stopPropagation(); const n = prompt("新名称", f.name); if (n) { try { await api.renameFolder(f.path, n); refresh(); } catch (e2) { setMsg(e2.message); } } }}>改名</button>
              <button className="danger" onClick={async (e) => { e.stopPropagation(); if (confirm(`删除「${f.name}」及其中所有内容？`)) { try { await api.deleteFolder(f.path); refresh(); } catch (e2) { setMsg(e2.message); } } }}>删除</button>
            </span>
          </div>
        ))}
        {files.map((f) => (
          <div className="row" key={f.key}>
            <span className="name" onClick={() => setPreview(f)}>{ICON(f.name)} {f.name}</span>
            <span>{fmtSize(f.size)}</span>
            <span className="tagcell">{f.tags.map((t) => <i key={t} onClick={() => setTagFilter(t)}>#{t}</i>)}</span>
            <span className="act">
              <button onClick={() => setMoveTarget(f)}>移动</button>
              <button className="danger" onClick={async () => { if (confirm(`删除「${f.name}」？`)) { try { await api.deleteFile(f.key); refresh(); } catch (e) { setMsg(e.message); } } }}>删除</button>
            </span>
          </div>
        ))}
        {!folders.length && !files.length && <div className="empty">（空文件夹）拖拽文件到窗口也可以上传</div>}
      </div>

      {preview && (
        <div className="modal" onClick={() => setPreview(null)}>
          <div className="box" onClick={(e) => e.stopPropagation()}>
            <div className="mhead"><b>{preview.name}</b><span onClick={() => setPreview(null)}>✕</span></div>
            {(isImg(preview.name) && <img src={api.downloadUrl(preview.key)} alt="" />) ||
             (isVid(preview.name) && <video src={api.downloadUrl(preview.key)} controls />) ||
             <p>暂无预览，请下载查看</p>}
            <a href={api.downloadUrl(preview.key)} download={preview.name}>⬇ 下载</a>
          </div>
        </div>
      )}

      {moveTarget && (
        <div className="modal" onClick={() => setMoveTarget(null)}>
          <div className="box small" onClick={(e) => e.stopPropagation()}>
            <div className="mhead"><b>移动「{moveTarget.name}」</b><span onClick={() => setMoveTarget(null)}>✕</span></div>
            <p>目标文件夹（留空为根目录）：</p>
            <input autoFocus defaultValue={path} placeholder="如 docs/2026" />
            <div className="mfoot">
              <button onClick={async (e) => {
                const to = e.target.closest(".box").querySelector("input").value.trim();
                try { await api.patchFile(moveTarget.key, { name: moveTarget.name, folder: to }); setMoveTarget(null); setMsg("已移动"); refresh(); }
                catch (e2) { setMsg(e2.message); }
              }}>确认移动</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
