# Deploying Guandan on a Linux Cloud Server

This guide explains how to run the Guandan platform on any Linux virtual machine (AWS EC2, DigitalOcean Droplet, Hetzner Cloud, GCP Compute Engine, etc.) using Docker and Docker Compose.

## 1. Prerequisites

On a fresh Ubuntu 24.04 (or Debian 12) server with at least 2 vCPUs and 2 GB RAM, install Docker Engine and the Compose plugin:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in so the `docker` group takes effect.

## 2. Configuration

Clone the repository onto the server and create a `.env` file in the repository root with your production settings:

```bash
git clone <your-repo-url> guandan
cd guandan
```

Example `.env`:

```dotenv
POSTGRES_USER=guandan
POSTGRES_PASSWORD=replace-with-a-strong-random-password
POSTGRES_DB=guandan

# AI players (Anthropic Messages API)
AI_MODEL=claude-haiku-5-5
ANTHROPIC_API_KEY=sk-ant-...

# Email verification, password reset, and private table invitations
EMAIL_PROVIDER=smtp
SMTP_URL=smtps://user:password@smtp.example.com:465
EMAIL_FROM=Guandan <noreply@example.com>

# Optional Cloudflare Turnstile bot protection
TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=

# Optional short label shown in the nav bar
BUILD_LABEL=
```

Never set `TEST_MODE=1` in production (it defaults to `0`).

## 3. Database and Starting the Platform

`compose.yaml` starts PostgreSQL 16 (`db`), two copies of the game server (`server`), and the reverse proxy (`proxy`) on port `8080`. The server copies automatically run schema migrations under a Postgres advisory lock on first boot — no separate migration command is needed.

Start the platform in detached mode:

```bash
docker compose up -d --build
```

Verify that the cluster is healthy:

```bash
curl http://127.0.0.1:8080/health
```

You should see a `200 OK` JSON response such as:

```json
{"ok":true,"copy":"<container-id>","cpu":0.02,"memory":0.08,"tables":0}
```

### Scaling server copies

To run more (or fewer) copies of the game server, pass `--scale server=<n>`:

```bash
docker compose up -d --scale server=4
```

The proxy automatically discovers added and removed copies via Docker DNS, routes each table's WebSocket connections (`?copy=`) to its owner copy, and spreads new tables across non-busy copies.

### Database persistence and backups

PostgreSQL data is stored in the named Docker volume `pgdata`. To take a logical backup at any time:

```bash
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-guandan}" "${POSTGRES_DB:-guandan}" > backup.sql
```

## 4. HTTPS and Reverse Proxy (Caddy)

Because room voice uses browser microphone access (`getUserMedia`) and WebSockets (`wss://`), serve the site over HTTPS. Install [Caddy](https://caddyserver.com/) on the host to obtain automatic Let's Encrypt certificates and terminate TLS in front of `localhost:8080`:

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

Edit `/etc/caddy/Caddyfile`:

```caddyfile
guandan.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

Open firewall ports `80` and `443` (and keep `8080` and `5432` closed to the public internet). Caddy handles HTTP/HTTPS and WebSocket upgrades (`/ws` and `/ws/voice`) automatically with no idle timeout on active pinged connections.

## 5. Moving to a New Version

To deploy a new release:

```bash
cd guandan
git pull --ff-only
docker compose build
docker compose up -d
```

When `docker compose up -d` stops each old `server` container with `SIGTERM`, that copy answers `503` at `/health`, releases its tables in Postgres, and closes its connections so players reconnect cleanly to the new copies with their hands, levels, and a full turn preserved.
