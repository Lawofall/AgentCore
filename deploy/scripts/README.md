# `deploy/scripts/`

生产机、CDN、SSH。凭据只读 `deploy/.env.deploy.local`（不入仓）。

顶层 compose / nginx / systemd → [`deploy/README.md`](../README.md)。  
本机门禁 / 发版编排 → [仓根 `scripts/`](../../scripts/README.md)。  
后端 dogfood 探针 → [`apps/server/scripts/`](../../apps/server/scripts/README.md)。

| 类 | 例子 |
|----|------|
| 后端部署 | `remote-build-deploy.mjs`、`guest-base-id.mjs`、`finish-server.sh`、`deploy-server.sh`、`resume-finish.mjs`（镜像已在机上时续跑 finish） |
| 备份 / 探活 | `backup.sh`、`restore.sh`、`healthcheck.sh`、`check-remote-build.mjs` |
| 安装包 CDN | `sync-release-cdn.mjs`、`prune-release-cdn.mjs`、`probe-updater-cdn.mjs`、`downloads-remote-install.sh` |
| 管理后台机上 Nginx | `admin-remote-install.sh` |
| Pages 直传 | `wrangler-pages-deploy.mjs`、`load-deploy-env.mjs` |
| CORS / Capacitor | `check-capacitor-cors.mjs`（出 APK 前必跑；补洞直接改机上 `production.env` 的 `CORS_ALLOW_ORIGINS` 后 force-recreate api） |
| 公网 DNS / HTTPS | `public-dns-https.mjs`（lib：被仓根 `scripts/release-ship.mjs` import，无独立 CLI） |
| 产品公告上生产 | `publish-product-notice.mjs`（文案套模板走仓根 `pnpm release:notice`） |
| 平台池只读 | `probe-platform-pool.mjs`（唯一入口；同名 `.py` 是拷进容器执行的探针体，勿当重复稿删） |
