# File Vault Pro —— 多账号私有文件库

- 邮箱+密码注册登录，会话 30 天；每人独立 Netlify Blobs store（`u_<userId>`），天然隔离
- 真文件夹：多级、新建、改名、移动、整树删除；文件改名/移动/标签/搜索/预览/下载
- 单文件 ≤ 4.5MB（Netlify Functions 请求体上限），每用户配额 512MB

## 目录
```
index.html
netlify.toml
src/                 前端 React
netlify/functions/
  auth.mjs           注册/登录/登出/me/改密码
  files.mjs          文件列表/上传/改名移动/删除
  folders.mjs        文件夹 CRUD
  download.mjs       下载（支持 Range）
  health.mjs
  lib/auth.mjs       鉴权、store、路径安全
  lib/fs.mjs         文件夹树操作
```

## 本地
npm install
netlify dev        # http://localhost:8888

## 部署
推到 GitHub → Netlify 导入（构建 npm run build，发布 dist）→
Site settings → Environment variables 添加：
  BLOB_READ_WRITE_TOKEN（Netlify Blobs 自动提供，一般无需手动加）
  VAULT_SESSION_SECRET（可选）
