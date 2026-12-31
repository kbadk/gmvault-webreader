# Gmvault Webreader

A web interface for browsing, reading and searching through [Gmvault backups](https://github.com/guillaumeaubert/gmvault-docker) that look something like this:

```
$ tree -F db
db/
├── 2006-01/
│   ├── 123456788.eml.gz
│   ├── 123456788.meta
│   ├── 123456789.eml.gz
│   ├── 123456789.meta
│   └── ...
├── 2006-02/
│   ├── 223456788.eml.gz
│   ├── 223456788.meta
│   └── ...
└── ...
```

The app creates an SQLite [index](#index) of the emails and uses it to list and search them. When you open an email,
the app reads its `.eml.gz` file from the backup.

Attachments are listed below each email and can be opened (PDFs, images and text) or downloaded. Emails are rendered in
a sandboxed iframe and scripts are removed.

### Inbox
![Screenshot of the inbox](screenshot-inbox.png "Screenshot of the inbox")

### Search
![Screenshot of a search](screenshot-search.png "Screenshot of a search")

### Email view
![Screenshot of an email](screenshot-email.png "Screenshot of an email")

## Usage

```yaml
services:
  gmvault-webreader:
    image: kbadk/gmvault-webreader
    ports:
      - 127.0.0.1:6114:6114
    volumes:
      - /path/to/gmail/db:/db:ro
      - /path/to/index:/index
    environment:
      - WEB_ROOT=/mail/
      - TZ=Europe/Copenhagen
    restart: unless-stopped
```

The app stores the [search index](#index) in `/index`. Without this volume, it rebuilds the index every time the
container is recreated.

Or if you insist on running it bare metal:

- Install Node 22.16 or later.
- Download (and extract) or clone this repository.
- Install dependencies: `npm ci`.
- Build JavaScript bundle: `npm run build`
- Point `MAIL_ROOT` at your Gmvault backup directory, e.g. `export MAIL_ROOT=/path/to/gmail/db` (or set `mailRoot` in
  `config.js`).
- Start the thing: `npm start`.
- Point your browser at http://localhost:6114/.

### Configuration

Can be configured through environment variables (or alternatively `config.js`).

| Variable name | Default value               | Description                               |
| ------------- | --------------------------- | ----------------------------------------- |
| `WEB_ROOT`    | /                           | Web root directory                        |
| `PORT`        | 6114                        | Listening port                            |
| `MAIL_ROOT`   | /db                         | Path to Gmvault backups                   |
| `INDEX_DIR`   | `index`, `/index` in Docker | Directory for the search index            |
| `TZ`          | UTC in Docker               | Time zone of the log (not in `config.js`) |

The only ones you should really configure are `WEB_ROOT` and `TZ`. `PORT`, `MAIL_ROOT` and `INDEX_DIR` should instead
be mapped when running it with Docker.

If you want this thing to run behind a reverse proxy (and you should), you can setup Nginx something like this.
The app has no login, so the examples below add basic auth:

    server {
    	listen 80;

    	location /mail {
    		auth_basic "Mail";
    		auth_basic_user_file /etc/nginx/.htpasswd;
    		proxy_pass http://localhost:6114;
    		proxy_http_version 1.1;
    		proxy_set_header Upgrade $http_upgrade;
    		proxy_set_header Connection "Upgrade";
    		proxy_set_header X-Forwarded-Host $http_host;
    	}
    }

Create the password file with `htpasswd -c /etc/nginx/.htpasswd alice`.

The `X-Forwarded-Host` header is required: the websocket only accepts connections whose `Origin` matches the host
the app is served from, so that other websites can't read your email through it.

Or with Caddy (create the password hash with `caddy hash-password`):

```
:80 {
	basic_auth /mail* {
		alice $2a$14$...
	}
	reverse_proxy /mail* localhost:6114
}
```

When serving this application from a sub folder (e.g. `/mail` in the above), remember to
configure `WEB_ROOT` accordingly (e.g. `WEB_ROOT=/mail/`).

## Searching

Searches are case-insensitive and match substrings. An email must contain all the words, in any order. Use quotes for an
exact phrase.

The subject, addresses, attachment names and body text are searched. Words with a dot, e.g. `facebook.com`, also match
link domains. Attachment contents are not searched.

### Index

The index is created the first time the app starts, newest emails first. Until it's finished, you can only see and
search the emails indexed so far. After that, the app checks for new emails every 5 minutes.

Emails deleted from the backup stay in the index, with the first 1000 characters of the text. To remove them, stop the
app, delete the files in `INDEX_DIR` and start it again.
