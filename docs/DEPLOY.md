# Deploying Fulgoria

> **English** · [Español](i18n/DEPLOY.es.md) · [Français](i18n/DEPLOY.fr.md) · [Português](i18n/DEPLOY.pt.md) · [Italiano](i18n/DEPLOY.it.md) · [中文](i18n/DEPLOY.zh.md) · [日本語](i18n/DEPLOY.ja.md)

Fulgoria ships a **thin server** (`server.js`, Node/Express) that does only two things: serve the
static app and handle an optional login from the `.env`. **The document is processed 100% in the
browser and never reaches the server** — there is no database, no queue, no worker. The server is
just the door.

Four ways to run it, from easiest to most controlled:

1. [Quick local run](#0-secrets-first) (Node) — no Docker.
2. [Docker / Compose](#2-docker--compose) — any host.
3. [EasyPanel](#3-easypanel) — one‑click‑ish on your own server.
4. Then: [environment reference](#environment-reference) and the [production checklist](#going-to-production).

---

## 0. Secrets first

If you want a login (recommended for anything public), set these in your `.env`:

```bash
cp .env.example .env
```

```ini
AUTH_ENABLED=true
AUTH_USER=diego
AUTH_PASSWORD=your-password     # plain text, like Escriba/Fisherboy
COOKIE_SECURE=true              # true behind HTTPS; false only for local http://
```

`SESSION_SECRET` (signs the session cookie) and `DOCS_CLAVE` (encrypts the documents) are
**generated on first start** if you don't set them, and kept in `DATA_DIR/.secretos` (folder
`0700`, files `0600`; never logged). `DOCS_CLAVE` is generated only on a fresh install: an existing
unencrypted database stays unencrypted. Back up the volume: without the key, saved documents can't
be read. To keep the key apart from the data (or with `ALMACENAMIENTO=s3`), set it yourself:

```bash
openssl rand -hex 32
# No openssl on Windows? -> node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

> **Prefer not to store the password in clear?** Use a bcrypt hash instead: run `node server.js --hash 'your-password'` and paste the `$2a$...` into `AUTH_PASSWORD` (the server auto-detects it).
>
> **Don't want a login** (private network / local only)? Set `AUTH_ENABLED=false` and skip the secrets.

---

## 1. Quick local run (Node)

```bash
npm install
npm start            # → http://localhost:3000
```

That's it. Node ≥ 18. To change the port, set `PORT` in the `.env`.

---

## 2. Docker / Compose

With Docker Desktop (Windows/Mac) or any Docker host. The compose file uses the published image,
turns on studio mode and keeps everything in a named volume:

```bash
AUTH_USER=admin AUTH_PASSWORD=your-password docker compose up -d   # → http://localhost:3000
# or put them in a .env (cp .env.example .env); `docker compose up --build` builds from source
```

Single image, by hand:

```bash
docker build -t fulgoria .
docker run -d --name fulgoria --env-file .env -p 3000:3000 fulgoria
```

Or pull the prebuilt image (no build) — published to GHCR by CI on every push to `main`:

```bash
docker run -d --name fulgoria --env-file .env -p 3000:3000 ghcr.io/diegoparras/fulgoria:latest
```

```bash
docker logs -f fulgoria     # follow logs
docker rm -f fulgoria       # stop & remove
```

> On Docker Desktop you serve plain `http://localhost`, so set `COOKIE_SECURE=false` (otherwise
> the login cookie isn't sent and you can't stay logged in).

---

## 2b. Managed hosting (PikaPods, Railway, Elestio, Coolify, Dokploy…)

Fulgoria is a single container with one volume, so any platform that runs a Docker image works.
The whole setup:

| Setting | Value |
|---|---|
| Image | `ghcr.io/diegoparras/fulgoria:latest` (multi‑arch) |
| Port | `3000` (HTTP; put the platform's HTTPS in front) |
| Volume | `/data` (database, documents and generated keys) |
| Health check | `GET /api/health` → `200 {"ok":true}` (also built into the image) |
| Required env | `AUTH_USER`, `AUTH_PASSWORD`, `PERSISTENCIA=on` |
| Optional env | everything else in the [reference](#environment-reference) |

No secrets to generate: `SESSION_SECRET` and `DOCS_CLAVE` are created on first start (see
section 0). The image runs as an unprivileged user (`node`) and needs no extra capabilities.

---

## 3. EasyPanel

EasyPanel can **pull the prebuilt image** or **build from the repo**. Pulling is simplest.

### Option A — pull the image (recommended)

1. In EasyPanel: **Create → App → Docker Image**.
2. Image: `ghcr.io/diegoparras/fulgoria:latest`
   *(published automatically by GitHub Actions; for a private package, add a GHCR registry
   credential in EasyPanel first, or make the package public).*
3. **Port:** container `3000` → map to your domain. EasyPanel terminates HTTPS for you.
4. **Environment** (see the [reference](#environment-reference)):
   ```ini
   AUTH_ENABLED=true
   AUTH_USER=diego
   AUTH_PASSWORD=<your-password>
   SESSION_SECRET=<random hex>
   COOKIE_SECURE=true
   ```
5. Deploy. There's nothing else — no Redis, no worker. Without studio mode it's stateless; with
   `PERSISTENCIA=on`, mount a volume on `/data` (see [Studio mode](#4-studio-mode-saving-the-work)).

### Option B — build from source

1. **Create → App → GitHub repo**, point it at `diegoparras/fulgoria`.
2. Build type: **Dockerfile** (the repo has one). Same port / env as above.

> EasyPanel sits behind HTTPS, so keep `COOKIE_SECURE=true`.

---

## 4. Studio mode (saving the work)

By default Fulgoria saves nothing on the server. With `PERSISTENCIA=on`, the **Reconcile** screen
works per client → bank account → month and saves documents (statements, ledgers), decisions,
work papers, items carried to the next month and the month's status (draft → prepared → reviewed
→ closed), plus studio‑wide templates and an audit log. Processing still happens in the browser;
the server stores.

- **Metadata** (clients, accounts, months, audit): SQLite at `DATA_DIR/fulgoria.sqlite`.
- **Documents**: on disk (`ALMACENAMIENTO=disco`, under `DATA_DIR`) or in an S3‑compatible bucket
  (`ALMACENAMIENTO=s3`: Cloudflare R2, AWS S3, MinIO).
- **Encryption**: with `DOCS_CLAVE` (32 bytes, `openssl rand -hex 32`) every document is encrypted
  with AES‑256‑GCM *before* leaving the process — neither the disk nor the bucket provider sees the
  content. **Keep the key safe: without it the stored documents cannot be read.**
- **Backups**: every `BACKUP_HORAS` the database is copied (`VACUUM INTO`) to `backups/` in the same
  storage (encrypted too if there's a key). On demand: `node server.js --backup`. With a bucket, add a
  lifecycle rule to expire old `backups/` objects.
- **Restoring a backup**: `node server.js --copias` lists them and `node server.js --restaurar backups/<file>.sqlite`
  restores one (in EasyPanel: the service's Console). It checks the file is a Fulgoria database that can
  be decrypted with the current `DOCS_CLAVE`, keeps the current one as `fulgoria.sqlite.antes-<date>` and
  replaces it. Then **restart** the service.
- **Client response links**: from "Ask the client", a preparer creates a link (`/r/<token>`) where the
  client answers what each movement is, with no account. Only those movements are shown; the link
  expires in 30 days and can be revoked; only a hash of the token is stored. Answers show up in the inbox.
  The client can also attach the invoice or receipt (PDF or photo, up to 10 MB, recognized by content),
  stored encrypted like any other document.

**EasyPanel**: *Mounts → Volume →* mount path `/data` (the image sets `DATA_DIR=/data`). Without the
volume, everything saved is lost on the next deploy — even with R2/S3, because the database lives in
`/data`.

**Cloudflare R2**: create a bucket and an *R2 API token* with *Object Read & Write* on that bucket, then:

```ini
PERSISTENCIA=on
ALMACENAMIENTO=s3
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=<bucket>
S3_ACCESS_KEY_ID=<token access key>
S3_SECRET_ACCESS_KEY=<token secret>
DOCS_CLAVE=<openssl rand -hex 32>
```

**AWS S3**: same, with `S3_ENDPOINT=https://s3.<region>.amazonaws.com` and `S3_REGION=<region>`; an IAM
user limited to `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `arn:aws:s3:::<bucket>/*`.

**Roles.** In studio mode each person has a role: `lector` (read‑only), `preparador` (loads
documents, reconciles, marks *prepared*), `revisor` (also reviews, closes and reopens months) and
`admin` (also manages users). *Standalone*: the `.env` user is admin and adds the others from
**Reconcile → Users** (stored in the studio database, bcrypt‑hashed; role changes and deactivations
apply immediately). *Federated with Lockatus*: the role comes from the hub's token; map names with
`LOCKATUS_ROLES=contador=preparador,socio=revisor`; unknown roles get `lector`. With
`REVISION_INDEPENDIENTE=on`, whoever prepared a month cannot review it.

## 5. AI for new banks (optional)

When a bank statement can't be read with a template or auto‑detection, the AI proposes the column
layout. **The model never receives the statement**: only an anonymous skeleton (each cell's position
and type, amounts and dates reduced to their format — no names, amounts or account numbers), sanitized
again on the server. The balance rule decides: a proposal is used only if the balances close, and it
is then saved as the bank's template (the AI is used once per bank, not once per statement).

**From the screen (recommended).** In studio mode an admin opens **Reconcile → AI** and chooses
**No AI**, **Local AI** (Ollama, LM Studio, vLLM — nothing leaves the firm) or **External AI** (Claude,
OpenAI, Gemini or OpenRouter). Both configurations are kept, so switching doesn't lose the other one,
and whatever is in the `.env` shows up pre‑filled. Then the model (**See models** lists the
ones the key can use), the API key, an optional URL and an optional temperature, then **Test** and
**Save**. The key is stored encrypted with `DOCS_CLAVE` and never sent back to the browser (only its
last 4 characters). The choice overrides the `.env` (**No AI** turns it off even if the `.env` has one);
**Back to .env** removes it.

**Temperature:** leave it empty (recommended). Some models reject it (OpenAI reasoning models such as
GPT‑6 Luna, current Claude models): if the provider rejects it, Fulgoria retries without it and
remembers that for the model. `max_tokens` is never sent to OpenAI‑compatible APIs for the same reason.

**Or from the `.env`:**

```ini
IA_PROVEEDOR=anthropic            # anthropic | openai | gemini | openrouter | local
IA_MODELO=claude-opus-5-5         # default for anthropic; required for the others
IA_API_KEY=<key>                  # anthropic may use ANTHROPIC_API_KEY; local needs none
IA_URL=                           # local: e.g. http://ollama:11434/v1 (Ollama), LM Studio, vLLM
IA_TEMPERATURA=                   # optional, 0–2; empty = not sent
IA_MAX_POR_HORA=30                # queries per person per hour
```

With Claude, the request uses structured outputs (JSON Schema) and server‑side fallback if the model
declines. GPT / Gemini / OpenRouter / local models go through the OpenAI‑compatible chat API (structured
output when supported, plain JSON otherwise).

---

## Environment reference

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port the server listens on. |
| `AUTH_ENABLED` | `true` | `false` serves the app with **no login** (local / private network). |
| `AUTH_USER` | — | Username for the login. Required when `AUTH_ENABLED=true`. |
| `AUTH_PASSWORD` | — | The login password, **plain text** (like Escriba/Fisherboy). Optionally a bcrypt hash (`node server.js --hash '…'`) if you'd rather not store it in clear. |
| `SESSION_SECRET` | generated | Secret that signs the session cookie. Empty → generated on first start and kept in `DATA_DIR/.secretos`. Set it (same value on every replica) if you run more than one. |
| `SESSION_TTL_HOURS` | `12` | How long a login stays valid. |
| `COOKIE_SECURE` | `true` | Send the session cookie only over HTTPS. Set `false` for local `http://`. |
| `ESCRIBA_URL` | — | Destination of the **"Send to Escriba"** button. Empty → `/`. Set your Escriba's URL (or an internal path if same‑domain). |
| `PERSISTENCIA` | `off` | `on` enables studio mode (saves clients, accounts, months and documents). |
| `DATA_DIR` | `./data` (`/data` in the image) | Database and, with `disco`, documents. Mount a volume here. |
| `ALMACENAMIENTO` | `disco` | `disco` or `s3` (R2 / S3 / MinIO) for documents. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PREFIJO` | — | Bucket settings for `ALMACENAMIENTO=s3`. |
| `DOCS_CLAVE` | generated (fresh install) | 32‑byte key (hex/base64) to encrypt documents with AES‑256‑GCM. Empty on a fresh install → generated and kept in `DATA_DIR/.secretos`. Set it yourself to keep it apart from the data. |
| `BACKUP_HORAS` | `24` | Database backup interval (hours). `0` disables. |
| `DOC_MAX_MB` | `25` | Maximum size of an uploaded document. |
| `REVISION_INDEPENDIENTE` | `off` | `on`: whoever prepared a month cannot review it. |
| `LOCKATUS_ROLES` | — | Federated: map Lockatus role names to `lector`/`preparador`/`revisor`/`admin`. |
| `IA_PROVEEDOR`, `IA_MODELO`, `IA_API_KEY`, `IA_URL`, `IA_TEMPERATURA`, `IA_MAX_POR_HORA` | — | AI for new banks (see section 5). An admin can also set it from the screen. |

Full list with comments: [`.env.example`](../.env.example).

---

## Going to production

Before exposing Fulgoria to anyone but you:

- [ ] Set `AUTH_USER`, `AUTH_PASSWORD` (your password, or a bcrypt hash) and `SESSION_SECRET`.
- [ ] **Do not** leave `AUTH_ENABLED=false` on anything reachable by others.
- [ ] `COOKIE_SECURE=true` behind HTTPS (EasyPanel / your reverse proxy terminates TLS).
- [ ] Keep the `.env` out of git and out of the image (it already is — `.gitignore` + `.dockerignore`).
- [ ] Keep secrets in a secret manager / the EasyPanel panel, not in a committed file.
- [ ] Without studio mode the document is processed in the browser and never stored, so there's no
      document data to protect on the server — but the login still gates *who* can use the app.
- [ ] With `PERSISTENCIA=on`: a volume on `/data`, `DOCS_CLAVE` set and stored somewhere safe
      (password manager), backups checked, and a bucket token limited to that bucket.
