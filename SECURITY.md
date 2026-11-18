# 安全策略

## 报告漏洞

请通过本仓库的 [GitHub Security Advisories](https://github.com/Flygeon/tiez/security/advisories/new) 私密报告，不要开公开 issue。请附上复现步骤、影响范围与版本（commit）。

## 支持范围

只维护 `main` 分支的最新提交。自托管部署请自行关注依赖更新（`npm audit`）。

## 部署基线

- 生产必须显式设置 `SESSION_SECRET` 与 `SETTINGS_SECRET`（≥16 字符），并放在环境变量或未提交的 `.env` 里
- 后台「设置」里保存的 SMTP、OAuth、通行密钥凭据用 `SETTINGS_SECRET` 派生的密钥加密落库；轮换该密钥会让已保存的密钥失效，需要重新填写
- 反向代理部署时设置 `TRUST_PROXY` 与 `WEB_ORIGIN`/`PUBLIC_API_URL`，并确保只信任自己的代理
