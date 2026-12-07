# 环境变量配置指南

**最后更新：2026-08-24**

> **注意**：标注 `[Zod 验证]` 的变量在应用启动时由 Zod schema 校验，格式不正确会导致启动失败。

## 本地开发 (apps/api/.env)

```bash
# ============================================
# 核心 [Zod 验证]
# ============================================
NODE_ENV=development
PORT=4101

# ============================================
# 数据库 [Zod 验证] — 必须以 postgresql:// 开头
# ============================================
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/study_abroad"

# ============================================
# Redis [Zod 验证] — 可选，不配置则退化为内存缓存
# ============================================
REDIS_URL=redis://localhost:6379
REDIS_RECONNECT_INTERVAL_MS=30000
REDIS_TRANSIENT_CIRCUIT_COOLDOWN_MS=30000
REDIS_CIRCUIT_BREAKER_COOLDOWN_MS=3600000

# ============================================
# JWT 认证 [Zod 验证] — 用 openssl rand -base64 32 生成
# ============================================
JWT_SECRET=your_jwt_secret_here_at_least_16_chars
JWT_REFRESH_SECRET=your_jwt_refresh_secret_here_at_least_16_chars
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# ============================================
# CORS [Zod 验证] — 多个域名用逗号分隔
# 注意：变量名是 CORS_ORIGINS（复数）
# ============================================
CORS_ORIGINS=http://localhost:4100

# ============================================
# OpenAI (AI 功能) [Zod 验证: OPENAI_API_KEY 可选]
# ============================================
OPENAI_API_KEY=sk-your_openai_api_key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini

# Optional dedicated chat configuration. Set key/base/model together or omit all.
# Existing OPENAI_* remain the embedding/moderation configuration.
# OPENAI_CHAT_API_KEY is supplied only from a managed secret, never committed.
# OPENAI_CHAT_BASE_URL=https://your-approved-chat-provider.example/v1
# OPENAI_CHAT_MODEL=gpt-5.4
# OPENAI_CHAT_TRANSPORT=sse
# OPENAI_CHAT_REASONING_EFFORT=none
# OPENAI_CHAT_TOKEN_LIMIT_MODE=upstream
LLM_PROVIDER=openai
# Harness core. All flags default off for local compatibility.
AI_AGENT_NATIVE_CLAUDE_V1=false
AI_AGENT_MODEL_ROUTING_V1=false
AI_AGENT_MODEL_ROUTING_CONFIG={}
# Native Claude requires LLM_PROVIDER=anthropic, flag=true, and managed credentials.
# ANTHROPIC_API_KEY is intentionally not populated in this template.
# ANTHROPIC_MODEL=claude-sonnet-5
# ANTHROPIC_BASE_URL=https://api.anthropic.com/v1
AI_AGENT_HARNESS_V1=false
AI_AGENT_HARNESS_MODE=advisory
AI_AGENT_APPROVALS_V1=false
AI_AGENT_APPROVAL_TTL_MS=900000
AI_AGENT_RUN_TTL_MS=86400000
AI_AGENT_RUN_RETENTION_DAYS=90
AI_AGENT_TRACE_RETENTION_DAYS=30
AI_AGENT_EXECUTION_LEASE_MS=120000
AI_AGENT_CONTEXT_V1=false
AI_AGENT_CONTEXT_RECENT_MESSAGES=10
AI_AGENT_ACCEPTANCE_V1=false
AI_AGENT_MAX_TOKENS_PER_RUN=24000
AI_AGENT_MAX_DURATION_MS=120000
# Declarative Skills. Dependencies are enforced by startup validation:
# AUTO_PUBLISH requires EVOLUTION, and EVOLUTION requires SKILLS.
AI_AGENT_SKILLS_V1=false
AI_AGENT_SKILLS_EVOLUTION_V1=false
AI_AGENT_SKILLS_AUTO_PUBLISH_V1=false

# ============================================
# College Scorecard (学校数据)
# ============================================
COLLEGE_SCORECARD_API_KEY=your_scorecard_api_key

# ============================================
# 邮件服务 [Zod 验证: 可选，Resend 交易邮件]
# 生产环境先在 Resend 验证 lumniedu.com，再使用 noreply@lumniedu.com 发信。
# 不要用 onboarding@resend.dev 给真实用户发送生产邮件。
# ============================================
RESEND_API_KEY=re_your_resend_api_key
EMAIL_FROM=noreply@lumniedu.com
EMAIL_FROM_NAME=Lumni
# Legacy SMTP_* variables are not used by EmailService.
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_USER=your_email_user
# SMTP_PASS=your_email_password

# ============================================
# 文件存储 [Zod 验证: 默认 local]
# STORAGE_TYPE: local | s3 | oss | cos
# ============================================
STORAGE_TYPE=local
# STORAGE_BUCKET=your-bucket-name
# STORAGE_REGION=us-east-1
# STORAGE_ACCESS_KEY=your-access-key
# STORAGE_SECRET_KEY=your-secret-key

# ============================================
# Sentry 监控 [Zod 验证: 可选，生产环境强烈建议]
# ============================================
SENTRY_DSN=https://your_dsn@sentry.io/xxx

# ============================================
# 限流配置 [Zod 验证: 有默认值]
# ============================================
THROTTLE_TTL=60
THROTTLE_LIMIT=100

# ============================================
# 前端地址 (用于邮件链接等)
# ============================================
FRONTEND_URL=http://localhost:4100

# ============================================
# 性能监控
# ============================================
# Prisma 慢查询阈值（毫秒），超过此值会 WARN 级别日志记录
PRISMA_SLOW_QUERY_MS=200
# 全局请求超时（毫秒），普通接口
REQUEST_TIMEOUT_MS=30000
# AI 接口请求超时（毫秒）
AI_REQUEST_TIMEOUT_MS=120000

# ============================================
# 构建元数据 [Zod 验证: 可选] — CI/CD 自动注入
# ============================================
# GIT_COMMIT_SHA=auto-injected
# BUILD_TIME=auto-injected

# ============================================
# AI Agent 外部搜索 (可选，不配置则搜索功能静默禁用)
# ============================================
# Google Custom Search API (https://console.cloud.google.com/apis/credentials)
GOOGLE_SEARCH_API_KEY=your_google_api_key
# Google Programmable Search Engine ID (https://programmablesearchengine.google.com/)
GOOGLE_SEARCH_ENGINE_ID=your_search_engine_id
# Tavily Search API (https://app.tavily.com/)
TAVILY_API_KEY=tvly-your_tavily_api_key

# ============================================
# AI Agent 安全 (可选)
# ============================================
SECURITY_STRICT_MODE=false
OPENAI_MODERATION_ENABLED=false

# ============================================
# AI Agent 任务队列 (可选)
# ============================================
TASK_QUEUE_ENABLED=true
TASK_QUEUE_CONCURRENCY=5

# ============================================
# AI Agent 可观测性 (可选)
# ============================================
TRACING_ENABLED=false
```

## Web 前端 (apps/web/.env.local)

```bash
NEXT_PUBLIC_API_URL=http://localhost:4101

# WebSocket URL（默认与 API_URL 相同，仅部署时 WS 域名不同时需要设置）
# NEXT_PUBLIC_WS_URL=http://localhost:4101

NEXT_PUBLIC_SENTRY_DSN=https://your_dsn@sentry.io/xxx
```

---

## 生产环境 (香港 VPS + Cloudflare)

### 根目录 .env.production

```bash
# ============================================
# 核心 [Zod 验证]
# ============================================
NODE_ENV=production
PORT=4101

# ============================================
# 数据库 (Docker Compose 变量)
# ============================================
POSTGRES_DB=studyabroad
POSTGRES_USER=studyabroad_user
POSTGRES_PASSWORD=你的安全密码_至少16位_使用openssl_rand生成

# ============================================
# 数据库 (API 连接) [Zod 验证]
# ============================================
DATABASE_URL="postgresql://studyabroad_user:密码@postgres:5432/studyabroad?connection_limit=10&pool_timeout=20"

# ============================================
# Redis
# ============================================
REDIS_PASSWORD=你的Redis密码_至少16位
REDIS_URL=redis://:密码@redis:6379
REDIS_RECONNECT_INTERVAL_MS=30000
REDIS_TRANSIENT_CIRCUIT_COOLDOWN_MS=30000
REDIS_CIRCUIT_BREAKER_COOLDOWN_MS=3600000

# ============================================
# JWT 认证 [Zod 验证]
# 使用: openssl rand -base64 32
# ============================================
JWT_SECRET=生成的32位以上密钥
JWT_REFRESH_SECRET=生成的32位以上密钥
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# ============================================
# CORS [Zod 验证] — 多个域名用逗号分隔
# 注意：变量名是 CORS_ORIGINS（复数）
# ============================================
CORS_ORIGINS=https://your-app.pages.dev,https://your-custom-domain.com

# ============================================
# 前端地址 (用于邮件链接等)
# ============================================
FRONTEND_URL=https://your-app.pages.dev

# ============================================
# OpenAI [Zod 验证: OPENAI_API_KEY 可选]
# ============================================
OPENAI_API_KEY=sk-你的密钥
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini

# 聊天专用配置：API_KEY/BASE_URL/MODEL必须一起配置；省略则兼容原路径。
# 原OPENAI_*仍供Embedding/Moderation使用，不要改成聊天Relay地址。
# OPENAI_CHAT_API_KEY仅从受保护Secret注入，禁止提交。
# OPENAI_CHAT_BASE_URL=https://your-approved-chat-provider.example/v1
# OPENAI_CHAT_MODEL=gpt-5.4
# OPENAI_CHAT_TRANSPORT=sse
# OPENAI_CHAT_REASONING_EFFORT=none
# OPENAI_CHAT_TOKEN_LIMIT_MODE=upstream
LLM_PROVIDER=openai
# Harness core. Enable production values only through reviewed deploy config.
AI_AGENT_NATIVE_CLAUDE_V1=false
AI_AGENT_MODEL_ROUTING_V1=false
AI_AGENT_MODEL_ROUTING_CONFIG={}
# Native model identity and credentials must pass acceptance before enabling.
# ANTHROPIC_API_KEY is supplied by the administrator, never committed.
# ANTHROPIC_MODEL=claude-sonnet-5
# ANTHROPIC_BASE_URL=https://api.anthropic.com/v1
AI_AGENT_HARNESS_V1=false
AI_AGENT_HARNESS_MODE=advisory
AI_AGENT_APPROVALS_V1=false
AI_AGENT_APPROVAL_TTL_MS=900000
AI_AGENT_RUN_TTL_MS=86400000
AI_AGENT_RUN_RETENTION_DAYS=90
AI_AGENT_TRACE_RETENTION_DAYS=30
AI_AGENT_EXECUTION_LEASE_MS=120000
AI_AGENT_CONTEXT_V1=false
AI_AGENT_CONTEXT_RECENT_MESSAGES=10
AI_AGENT_ACCEPTANCE_V1=false
AI_AGENT_MAX_TOKENS_PER_RUN=24000
AI_AGENT_MAX_DURATION_MS=120000
# AUTO_PUBLISH requires EVOLUTION, and EVOLUTION requires SKILLS.
AI_AGENT_SKILLS_V1=false
AI_AGENT_SKILLS_EVOLUTION_V1=false
AI_AGENT_SKILLS_AUTO_PUBLISH_V1=false

# ============================================
# 邮件服务 [Zod 验证: 可选，Resend 交易邮件]
# 生产环境先在 Resend 验证 lumniedu.com，再使用 noreply@lumniedu.com 发信。
# 不要用 onboarding@resend.dev 给真实用户发送生产邮件。
# ============================================
RESEND_API_KEY=re_your_resend_api_key
EMAIL_FROM=noreply@lumniedu.com
EMAIL_FROM_NAME=Lumni
# Legacy SMTP_* variables are not used by EmailService.
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_USER=your-email@example.com
# SMTP_PASS=your-email-password

# ============================================
# 文件存储 [Zod 验证]
# ============================================
STORAGE_TYPE=s3
STORAGE_BUCKET=your-bucket-name
STORAGE_REGION=us-east-1
STORAGE_ACCESS_KEY=your-access-key
STORAGE_SECRET_KEY=your-secret-key

# ============================================
# 学校数据 API
# ============================================
COLLEGE_SCORECARD_API_KEY=你的API密钥

# ============================================
# Sentry 监控 [Zod 验证: 可选，生产环境强烈建议]
# ============================================
SENTRY_DSN=https://xxx@sentry.io/xxx

# ============================================
# 限流配置 [Zod 验证]
# ============================================
THROTTLE_TTL=60
THROTTLE_LIMIT=100

# ============================================
# 性能监控
# ============================================
PRISMA_SLOW_QUERY_MS=200
REQUEST_TIMEOUT_MS=30000
AI_REQUEST_TIMEOUT_MS=120000

# ============================================
# AI Agent 外部搜索（可选）
# ============================================
# Google Custom Search API
GOOGLE_SEARCH_API_KEY=your_google_api_key
GOOGLE_SEARCH_ENGINE_ID=your_search_engine_id
# Tavily Search API
TAVILY_API_KEY=tvly-your_tavily_api_key

# ============================================
# AI Agent 安全配置
# ============================================
SECURITY_STRICT_MODE=false
OPENAI_MODERATION_ENABLED=false

# ============================================
# AI Agent 任务队列
# ============================================
TASK_QUEUE_ENABLED=true
TASK_QUEUE_CONCURRENCY=5

# ============================================
# AI Agent 告警配置
# ============================================
# Slack Webhook URL (可选)
ALERT_SLACK_WEBHOOK=

# 邮件告警。只有同时配置 RESEND_API_KEY 才会成为真实投递通道；
# 没有 provider 凭据时服务会明确报告 email unavailable，仍安全持久化到 Redis。
ALERT_EMAIL_ENABLED=false
ALERT_EMAIL_RECIPIENTS=

# 企业微信/钉钉 (可选)
ALERT_WECHAT_WEBHOOK=
ALERT_DINGTALK_WEBHOOK=

# 告警聚合窗口 (秒)
ALERT_AGGREGATION_WINDOW=60
# 每分钟最大告警数
ALERT_MAX_PER_MINUTE=30
# 外部投递：由 HTTP Cron 每分钟处理，失败指数退避并留下脱敏投递记录。
ALERT_DELIVERY_MAX_ATTEMPTS=5
ALERT_DELIVERY_RETRY_SECONDS=60
ALERT_DELIVERY_BATCH_SIZE=50

# ============================================
# AI Agent 可观测性
# ============================================
TRACING_ENABLED=false
TRACING_SAMPLE_RATE=0.1
# 导出器: console, jaeger, zipkin, otlp
TRACING_EXPORTER=console
TRACING_ENDPOINT=http://jaeger:14268/api/traces
```

### Cloudflare Pages 环境变量

在 Cloudflare Dashboard → Pages → Settings → Environment variables 添加：

```bash
NEXT_PUBLIC_API_URL=https://api.your-domain.com
NEXT_PUBLIC_SENTRY_DSN=https://xxx@sentry.io/xxx
```

---

## 部署命令

```bash
# 1. 复制环境变量文件
cp ENV_TEMPLATE.md 参考，创建 .env.production

# 2. 启动生产服务
docker-compose -f docker-compose.prod.yml --env-file .env.production up -d

# 3. 查看日志
docker-compose -f docker-compose.prod.yml logs -f api

# 4. 初始化 SSL 证书 (首次)
docker-compose -f docker-compose.prod.yml run --rm certbot certonly \
  --webroot -w /var/www/certbot \
  -d api.your-domain.com \
  --email your@email.com \
  --agree-tos
```
