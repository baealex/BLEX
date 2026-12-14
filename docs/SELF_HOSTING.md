# Self-hosting BLEX

BLEX serves the blog, admin pages, and APIs from one Node.js process. The server applies Prisma migrations to its data directory when it starts.

## New installation

Create a `.env` file at the repository root. [`samples/.env`](../samples/.env) lists the common settings; fill in `SECRET_KEY` and `CIPHER_KEY` before starting.

| Setting | Value |
| --- | --- |
| `SITE_URL` | Base URL visitors use (scheme, hostname, and port). Local example: `http://localhost:20002`; production example: `https://blog.example.com` |
| `SECRET_KEY` | A random value generated with `openssl rand -hex 32` |
| `CIPHER_KEY` | A 32-byte ASCII value generated with `openssl rand -hex 16` |
| `INITIAL_SETUP_TOKEN` | Optional. When left empty, BLEX generates a token at startup and includes it in the setup URL |
| `BLEX_DATA` | Optional. Compose uses the `blex-data` named volume by default. Use an absolute path for a host directory |
| `BLEX_PORT_MAPPING` | Optional. Defaults to `127.0.0.1:20002:8040` |
| `BLEX_TRUSTED_PROXIES` | Required behind an HTTPS proxy. Comma-separated IP addresses or CIDR ranges of proxies that connect directly to BLEX |
| `DEVELOPER_API_MAX_UPLOAD_MB` | Optional. Upload size limit for post images and videos; defaults to 20 MB |
| `TZ` | Optional. Local time zone |
| `BLEX_DEFAULT_LANGUAGE` | Optional. Site recommendation and fallback when neither the account nor the browser has a supported preference. Use `ko` (the default) or `en`. See [Translation Guide](TRANSLATION_GUIDE.md) |
| `BLEX_READ_ONLY` | Optional. Set to `1` to open an already migrated database, such as a backup copy, without changing it. BLEX skips migrations and background jobs, blocks database writes, turns off sign-in, and does not require `SECRET_KEY` or `CIPHER_KEY` |

```sh
docker compose up --build -d
docker compose logs blex
```

Failed requests and background jobs are written to this log with their cause. Add `--timestamps` to show when each entry occurred.

To use a published image instead of building from source, replace `build:` in the `blex` service of `docker-compose.yml` with `image: baealex/blex:4`, then start it with `docker compose pull blex` and `docker compose up -d`. Each release is published as `baealex/blex:<version>`, `baealex/blex:<major>`, and `baealex/blex:latest`.

Follow the `/setup` URL in the logs to create the first administrator account. Use the admin settings to configure the site name and other site settings. See [Social Sign-in Setup](SOCIAL_LOGIN.md) to connect Google or GitHub.

Demoting an editor in admin settings hides their public profile and posts until they become an active editor again.

## HTTPS reverse proxy

For public deployments, use a reverse proxy such as nginx or Caddy to handle HTTPS and forward requests to BLEX's HTTP port. Set `SITE_URL` to the public HTTPS base URL. BLEX uses it for canonical URLs, share links, OAuth callbacks, RSS, and sitemaps.

A proxy on the same host can use the default port mapping at `127.0.0.1:20002`. Configure the proxy to forward the original client IP address and request protocol. Set `BLEX_TRUSTED_PROXIES` to the proxy IP addresses seen by BLEX. Without this setting, all visitors behind the proxy share a login rate limit: five failed attempts can block everyone from logging in for five minutes. Match the proxy's request-body limit to the upload limit.

## Backups

The data volume contains `db.sqlite3` and `media/`. Back up the database and media together so they represent the same point in time. Keep a copy of the environment file as well. While the database is in use, use SQLite's backup API or a consistent snapshot.

Work-log attachments are stored under `media/_work_logs/`. BLEX checks ownership or sharing permissions before serving them. Exclude this directory from public paths if you add a separate static file server.

BLEX prunes administrator logs older than 365 days and Developer API request logs older than 30 days shortly after startup and every 24 hours.

## Run containers directly

To run the container without Compose, build the image from the repository root.

```sh
docker build -t blex .
export BLEX_DATA=/absolute/path/to/blex-data
mkdir -p "$BLEX_DATA/media"
```

Set ownership so the container's `node` user (Linux UID 1000) can read from and write to the data directory and all media subdirectories. SQLite also writes journal files in the data directory.

Start the service with an environment file containing the settings above. BLEX creates or migrates the database before it starts serving.

```sh
docker run --rm --env-file /absolute/path/to/blex.env \
  --mount "type=bind,source=$BLEX_DATA,target=/var/lib/blex" \
  -p 127.0.0.1:20002:8040 blex
```

For later updates, start the new image with the same data directory. The runtime image includes FFmpeg and the compiled assets for both frontend builds.

## Upgrade an existing installation

[Upgrade from BLEX 3.14 to 4](UPGRADE_FROM_3.md) covers the one-time data import, the Compose changes, and how to roll back.

### Update between 4.x releases

Stop BLEX and back up the data volume before updating. Keep the backup until you no longer need to roll back.

For a Compose installation using a published image, set the intended tag on the `image:` line of the `blex` service in `docker-compose.yml`. Pull the image and start the service.

```sh
docker compose pull blex
docker compose up -d blex
```

For Compose builds from source, switch the checkout to the intended release and run `docker compose up --build -d blex`. BLEX applies pending migrations at startup.

The storage settings no longer carry a version in their names: `BLEX_V4_DB_PATH`, `BLEX_V4_MEDIA_PATH`, and `BLEX_V4_READ_ONLY` are now `BLEX_DB_PATH`, `BLEX_MEDIA_PATH`, and `BLEX_READ_ONLY`. An environment file that still sets a previous name keeps working, and BLEX logs a warning asking you to rename it. When both names are set, the previous name wins, so a custom path is not replaced by the image default. BLEX no longer reads `RESOURCE_URL`; profile picture and cover links use `SITE_URL` like every other media link.

### Roll back to an earlier 4.x release

Stop BLEX and save a copy of the current data. Restore the database and media backup taken before the update and start the matching older image. Writes since the backup will be absent from the restored installation.

Check migration compatibility before attempting to keep newer data. `0003_visit_counts` replaces `PostShareDailyCount`, which BLEX 4.3 still queries. Restore the pre-update backup when rolling back across that migration.

Follow the notes below for your release if you need to keep the current database.

- **4.6 to 4.5:** BLEX 4.5 still selects `FormTemplate.isPublic`, so template queries fail on the 4.6 database. Stop BLEX, back up `db.sqlite3`, and run this before you start 4.5:

  ```sql
  ALTER TABLE "FormTemplate" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;
  ```

  Existing templates receive `false`. Keep the `0005_visit_totals_totp_step_webhook_attempts` migration record. When returning to 4.6, stop BLEX and run `ALTER TABLE "FormTemplate" DROP COLUMN "isPublic";` before you start it again.

- **4.2 to 4.1:** BLEX 4.2 keeps the author of a deleted comment and marks the comment with `deletedAt`. BLEX 4.1 does not read that column, so it would show those comments again with their author and text. Stop BLEX, back up `db.sqlite3`, and run this before you start 4.1:

  ```sql
  UPDATE Comment SET authorId = NULL WHERE deletedAt IS NOT NULL AND authorId IS NOT NULL;
  ```

  `SELECT COUNT(*) FROM Comment WHERE deletedAt IS NOT NULL AND authorId IS NOT NULL;` must then return 0. The column and its migration record can stay, and updating to 4.2 again does not reapply the migration. The authors of those deleted comments are not kept.
