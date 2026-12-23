# Elemental 12

**Forked by System XII** from [Elemental 7](https://github.com/Nv7-GitHub/elemental7) by Nv7, which is itself
based on [Elemental 4](https://github.com/davecaruso/elemental4) by Dave Caruso. It is a fan-made remake of
[Elemental 3](http://htwins.net/elem3/) by HTwins. All of the original credits are kept in
[CREDITS.md](CREDITS.md). Thank you to everyone who built the games this one stands on.

Combine elements to invent new ones. Players see a home screen with the server list, a live scoreboard and the
newest elements. The game itself opens in its own pop-out window.

## What changed from Elemental 7

- **Home screen** with server cards, an online/offline status for each server, a scoreboard, the newest
  elements and your own progress. **Play** opens the game in a pop-out window, and the home screen can switch
  that window to another server.
- **Dark mode** on every page (Light / Auto / Dark). It also switches the game to the built-in dark theme.
- **Fewer downloads.** Nothing is downloaded up front: the client loads code for old server types, the tree view
  (p5) and the theme editor (Monaco) only when you use them. The game script is about 120 KB gzipped.
- **New server** on PostgreSQL. Each game server runs as its own process on its own port, with its own database
  on a shared database server. Two servers come set up: **Normal**, where suggestions are voted in (the classic
  Elemental 4/7 rules), and **Anarchy**, where the first suggestion for a combination is added straight away.
- **Singleplayer** runs entirely in the browser. Pick a pack on the home screen (Elemental 2, the Elemental 3
  archive, Melecie's Magic, The Shade Pack) or Freeplay, and turn any combination a pack lacks into your own
  element. Each pack keeps its own progress. Packs are compiled at build time, so Elemental 3's 27,208 elements
  are a single download of about 0.5 MB.
- **Admin client** on its own port: server settings, renaming and recolouring elements, removing recipes, blocking
  players, pending votes, an activity log and a database reset.
- **Add your own server** from the home screen. Older Elemental 4 and Elemental 7 servers still work through a
  compatibility layer (see [Compatibility](#compatibility)).
- The upstream Elemental 7 history has been merged, so this fork includes Elemental 7's later work, and the server
  that upstream deleted has been rewritten here.

## Services and ports

Each part is its own process. All of them speak plain HTTP, so you can put them behind your reverse proxy as
separate subdomains.

| Service | Command | Default port | Example subdomain |
| --- | --- | --- | --- |
| Web client (home screen and game) | `npm run start:web` | `WEB_PORT=8080` | `play.example.com` |
| Game servers: Normal and Anarchy, or as many as you like | `npm run start:server` | `PORT=8002`, `8001` | `normal.example.com`, `anarchy.example.com` |
| Admin client | `npm run start:admin` | `ADMIN_PORT=8090` | `admin.example.com` |
| PostgreSQL (yours) | | 5432 | not public |

`npm run start:all` starts all of them from the files in `config/` (see below).

## Quick start with Docker

```bash
cp .env.example .env
```

Edit `.env`: set `POSTGRES_PASSWORD`, `ADMIN_TOKEN` (any long random string), `ADMIN_PASSWORD` and
`GAME_SERVERS` (the public addresses of your game servers, for example
`https://normal.example.com,https://anarchy.example.com`). Then:

```bash
docker compose up -d --build
```

This starts Postgres, the web client on 8080, the Normal server on 8002, the Anarchy server on 8001 and the admin
client on 8090. Each game server gets its own database on the same Postgres. To use a database server you already
run, delete the `db` service from `docker-compose.yml` and set `DATABASE_URL` in `.env`.

## Running without Docker

You need Node.js 20 or newer and a PostgreSQL server.

```bash
npm ci
```

```bash
npm run build
```

```bash
cp config/shared.env.example config/shared.env
cp config/web.env.example config/web.env
cp config/admin.env.example config/admin.env
cp config/server-normal.env.example config/server-normal.env
cp config/server-anarchy.env.example config/server-anarchy.env
```

Edit the copies (at least `DATABASE_URL`, `ADMIN_TOKEN` and `ADMIN_PASSWORD`), then:

```bash
npm run start:all
```

`start:all` runs the web client, the admin client (only if `ADMIN_PASSWORD` is set) and one game server for every
`config/server-*.env` file. The part of the file name after `server-` becomes the server ID, so
`server-anarchy.env` uses the database `elemental_anarchy`. Crashed services are restarted. Values in the config
files win over the environment `start:all` was started with. With no `server-*.env` files at all, it starts
Normal on 8002 and Anarchy on 8001.

You can also run each service on its own, with environment variables or an env file:

```bash
node dist_server/server/index.js --env config/server-anarchy.env
```

To check a running setup, including through your reverse proxy:

```bash
WEB_URL=https://play.example.com ADMIN_URL=https://admin.example.com npm test
```

## Configuration

### Game server

| Variable | Default | |
| --- | --- | --- |
| `SERVER_ID` | `anarchy` | Short name; used for the default database name |
| `PORT` / `HOST` | `8001` / `0.0.0.0` | |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/postgres` | The database **server** |
| `DB_NAME` | `elemental_<SERVER_ID>` | This server's database, created if missing |
| `DB_AUTO_CREATE` | `true` | Needs the CREATEDB permission; otherwise create the database yourself |
| `DB_SSL`, `DB_POOL_SIZE` | `false`, `10` | |
| `SERVER_MODE` | `anarchy` | `anarchy` or `voting` (can be changed later in the admin client) |
| `SERVER_NAME`, `SERVER_DESCRIPTION`, `SERVER_ICON` | | Defaults for first start; editable in the admin client |
| `VOTE_THRESHOLD_EQUATION`, `VOTE_SCORES_EQUATION` | Elemental 4 defaults | Voting mode only |
| `PROXYCHECK_KEY` | | Optional proxycheck.io key to stop VPN votes |
| `ADMIN_TOKEN` | | Enables the admin API; must match the admin client |
| `TRUST_PROXY` | `true` | Read the player IP from `X-Forwarded-For`. Set `false` if the port is public |
| `CORS_ORIGINS` | `*` | Any Elemental client may connect, so leave this open unless you need to restrict it |

### Web client

| Variable | Default | |
| --- | --- | --- |
| `WEB_PORT` | `8080` | |
| `SITE_NAME` | `Elemental 12` | |
| `GAME_SERVERS` | `http://localhost:8002,http://localhost:8001` | Public server addresses shown on the home screen, comma separated |
| `LEGACY_SERVERS` | Nv7's original servers | Offered in "Add a server"; set it empty to hide the list |
| `SINGLEPLAYER` | `true` | |

The web client hands these to the browser at `/config.json`, so changing them needs only a restart, not a rebuild.

### Admin client

| Variable | Default | |
| --- | --- | --- |
| `ADMIN_PORT` | `8090` | |
| `ADMIN_PASSWORD` | | Required, at least 8 characters |
| `ADMIN_TOKEN` | | Same value as on the game servers |
| `ADMIN_SERVERS` | `GAME_SERVERS` | `url` or `label=url`, comma separated; internal addresses are fine. Add `#token` for a server with a different token |
| `ADMIN_SESSION_HOURS` | `12` | |

The admin token never reaches the browser: the admin client keeps it server-side and passes requests on to the
game servers.

## Reverse proxy

Point one subdomain at each port. Things to get right:

- **WebSockets**: game servers push new elements live over socket.io at `/socket.io/`. Forward `Upgrade` and
  `Connection` headers. Without them it falls back to slower polling.
- **X-Forwarded-For**: game servers use the player's IP for voting, so pass it on (`TRUST_PROXY=true` is the default).
- **HTTP or HTTPS**: everything works over plain HTTP. If the web client is served over **HTTPS**, browsers block
  plain `http://` game servers, so serve those over HTTPS as well. Put the addresses players actually use in
  `GAME_SERVERS`.

An nginx example for one game server:

```nginx
server {
    listen 80;
    server_name anarchy.example.com;
    location / {
        proxy_pass http://127.0.0.1:8001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## Compatibility

Players can add any server from the home screen (**Add a server**). The client recognises:

| Server | How it works |
| --- | --- |
| Elemental 12 | Full support, including the scoreboard and newest elements |
| Elemental 4 and Elemental 7 (the original server in this repository) | Same protocol (`/elemental.json`, `/api/v1/...`). Elemental 12 servers speak it too, so old clients can still connect to them |
| Nv7's Elemental 7 servers (`nv7`, `nv7single`, `nv7anarchy`) | Through the original adapters, loaded only when needed |
| Elemental 5, Elemental Reborn, Ledom's Elemental 4 (`elemental5`, `reborn`, `e4`, `le4`) | Through the original adapters, loaded only when needed |

Servers without an `/elemental.json` are detected from their Elemental 4 API. The scoreboard is only available on
Elemental 12 servers, because older servers do not publish one. Many of the original public servers are no longer
online.

## Development

| Folder | |
| --- | --- |
| `game/` | The game client (TypeScript); `game/home` is the home screen, `game/views` the HTML pages |
| `shared/` | Code shared by client and server, including the adapters for every server type |
| `server/` | The game server (Express, socket.io, PostgreSQL) |
| `admin/` | The admin client: `server.ts` plus a static page in `admin/public` |
| `web/` | The small Express server for the web client |
| `workshop/`, `res/` | Themes, element packs, sounds, music and images |

```bash
npm run watch:client
```

```bash
npm run watch:server
```

`npm run dev` builds everything in development mode and starts all services.

## Credits and licence

See [CREDITS.md](CREDITS.md) for everyone who made Elemental 3, 4, 7 and their themes, packs, music and sounds.
The original SVG artwork was designed in Figma
([project](https://www.figma.com/file/wrCKu78yrbRzMdHAS3EpNv/Elemental-4?node-id=0%3A1)).

Elemental 12 is free software under the [GNU GPL v3](LICENSE), like the projects it is based on.
