# Monura production installation

This folder is a self-contained, guided deployment kit for one Monura production server. It starts
the complete application:

- Monura with Pantry, Alerts, Zones, Planning, and Budget
- PostgreSQL for Monura
- Keycloak for login
- PostgreSQL for Keycloak

The existing Nginx proxy remains responsible for public HTTPS access. The databases are never
published to the host or proxy network.

## Before starting

You need:

1. SSH access to a Linux server.
2. Docker Engine with the `docker compose` command.
3. Git and OpenSSL.
4. Two public domains pointing to the server:
   - One for Monura, for example `monura.example.com`
   - One for login, for example `login.example.com`
5. Valid HTTPS certificates for both domains in the existing Nginx proxy.

Do not use an IP address or an HTTP-only address. Authentication cookies and passwords require
HTTPS.

## First installation

Connect to the server:

```bash
ssh YOUR_USER@YOUR_SERVER
```

Clone Monura and start the wizard:

```bash
git clone https://github.com/Snadretto/Monura_dev.git
cd Monura_dev
bash installation/install.sh
```

If Docker requires administrator permission on this server, use:

```bash
sudo bash installation/install.sh
```

The wizard asks for:

- The Monura domain
- The Keycloak/login domain
- Whether Nginx runs on the host or in Docker
- The existing proxy container/network when Nginx runs in Docker
- A Keycloak administrator username
- One initial Monura application username and email address

Strong passwords are generated automatically. The initial Monura user must set a new password on the
first login.

The initial build can take several minutes. Do not close the SSH window while it runs.

## Generated files

The wizard creates `installation/.runtime/`. It is excluded from Git.

| File | Contents |
| --- | --- |
| `deployment-info.txt` | Public URLs, domains, proxy targets, paths, and maintenance commands. No usernames or passwords. |
| `initial-credentials.txt` | Initial administrator and application credentials. Private, mode `0600`. |
| `compose.env` | Runtime configuration and database credentials needed for container restarts. Private, mode `0600`. |
| `nginx-monura.conf` | Generated only for host-installed Nginx. |

Save the credentials in a password manager. Do not email or commit `.runtime/`.

## Connect the existing Nginx proxy

The wizard does not replace or reconfigure the existing proxy. Open the generated
`installation/.runtime/deployment-info.txt` for the exact values.

### Nginx Proxy Manager or another Docker proxy

Create two Proxy Hosts:

| Public domain | Forward scheme | Forward host | Forward port |
| --- | --- | --- | --- |
| Your Monura domain | `http` | `monura-production-app` | `8000` |
| Your login domain | `http` | `monura-production-keycloak` | `8080` |

For both hosts:

- Request or select a valid SSL certificate.
- Enable Force SSL.
- Forward the original `Host`, `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Port`
  headers. Nginx Proxy Manager normally does this automatically.
- Do not expose the database containers.

The wizard attaches Monura and Keycloak to the Docker network already used by the proxy.

### Nginx installed directly on the server

The generated `installation/.runtime/nginx-monura.conf` contains both proxy definitions. Review how
the existing Nginx installation manages site files and certificates before installing it.

A common Debian/Ubuntu layout is:

```bash
sudo cp installation/.runtime/nginx-monura.conf /etc/nginx/conf.d/monura.conf
sudo nginx -t
sudo systemctl reload nginx
```

Then use the server's existing certificate process to enable HTTPS and forced HTTP-to-HTTPS
redirection for both domains. If the server uses Certbot with its Nginx integration, the usual
command is:

```bash
sudo certbot --nginx -d YOUR_MONURA_DOMAIN -d YOUR_LOGIN_DOMAIN
```

Do not attempt the first login until both URLs have valid HTTPS certificates.

## Verify the installation

Run:

```bash
bash installation/status.sh
```

Then open the health URL shown in `deployment-info.txt`. It must display:

```json
{"status":"ok"}
```

Open the Monura URL and sign in with the initial application user from
`initial-credentials.txt`. The administrator account is only for the Keycloak administration URL.

## Update Monura

```bash
cd Monura_dev
bash installation/update.sh
```

The update script creates a database backup, downloads the latest `main` branch, rebuilds the
application, and verifies both Monura and Keycloak.

## Back up

Create a backup:

```bash
bash installation/backup.sh
```

Backups are stored under `installation/backups/<UTC timestamp>/`. They contain private household and
authentication data. Copy them to encrypted storage on another machine.

For a daily backup at 03:15, open `crontab -e` and add one line using the absolute repository path:

```cron
15 3 * * * bash /absolute/path/Monura_dev/installation/backup.sh >> /absolute/path/monura-backup.log 2>&1
```

Periodically remove old backups only after confirming that another secure copy exists.

## Restore a backup

Restoring replaces all current Monura and Keycloak data:

```bash
bash installation/restore.sh installation/backups/YYYY-MM-DDTHH-MM-SSZ
```

The script requires typing `RESTORE` before it changes either database.

## Important production limits

- Monura currently stores web sessions in application memory. A restart signs everyone out.
- Run one Monura application container only; multiple replicas do not share sessions.
- Pantry and Budget data are household-wide. Every authenticated Monura user sees the same data.
- Changing either public domain after the first Keycloak import requires updating the Keycloak
  client configuration. Choose the final domains before installation.
- Only SSH (`22`) and Nginx (`80`/`443`) should be reachable through the server firewall.
- Keep `installation/.runtime/`, Docker volumes, and backups private.
