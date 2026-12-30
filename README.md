# Gmvault Webreader

A web interface for browsing, reading and searching through [Gmvault backups](https://github.com/guillaumeaubert/gmvault-docker) that look something like this:

    |-- 2006-01
    |   |-- 123456788.eml.gz
    |   +-- 123456789.eml.gz
    |   +-- ...
    |-- 2006-02
    |   |-- 223456788.eml.gz
    |   |-- 223456789.eml.gz
    |   |-- ...
    |-- ...
    |   |-- ...

The backup is only read, never changed. Listings and searches use a separate [index](#search), and emails are read from
the backup when you open them.

Attachments are listed below each email, and can be opened (PDFs, images and text) or downloaded. Emails are shown in a
sandboxed frame, so any scripts in them can't run.

### Inbox
![Screenshot of the inbox](screenshot-inbox.png "Screenshot of the inbox")

### Search
![Screenshot of a search](screenshot-search.png "Screenshot of a search")

### Email view
![Screenshot of an email](screenshot-email.png "Screenshot of an email")

The screenshots show the fictional test mailbox described under [Development](#development).

## Usage

- Download (and extract) or clone this repository.
- Build using Docker: `docker build . -t kbadk/gmvault-webreader`
- Run using Docker: `docker run -p 6114:6114 -v /path/to/gmail/db:/db:ro -v /path/to/index:/index kbadk/gmvault-webreader`
  - Mount a writable directory on `/index`. Without it, the [search index](#search) is rebuilt every time the container
    is recreated.
- Point your browser at http://localhost:6114/.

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

| Variable name | Default value               | Description                    |
| ------------- | --------------------------- | ------------------------------ |
| `WEB_ROOT`    | /                           | Web root directory             |
| `PORT`        | 6114                        | Listening port                 |
| `MAIL_ROOT`   | /db                         | Path to Gmvault backups        |
| `INDEX_DIR`   | `index`, `/index` in Docker | Directory for the search index |

The only one you should really configure is `WEB_ROOT`. `PORT`, `MAIL_ROOT` and `INDEX_DIR` should instead
be mapped when running it with Docker.

If you want this thing to run behind a reverse proxy (and you should), you can setup Nginx something like this:

    server {
    	listen 80;

    	location /mail {
    		proxy_pass http://localhost:6114;
    		proxy_http_version 1.1;
    		proxy_set_header Upgrade $http_upgrade;
    		proxy_set_header Connection "Upgrade";
    		proxy_set_header X-Forwarded-Host $http_host;
    	}
    }

The `X-Forwarded-Host` header is required: the websocket only accepts connections whose `Origin` matches the host
the app is served from, so that other websites can't read your email through it.

When serving this application from a sub folder (e.g. `/mail` in the above), remember to
configure `WEB_ROOT` accordingly (e.g. `WEB_ROOT=/mail/`).

## Search

A search finds emails that contain all the words, in any order, in the subject, senders, recipients, attachment names or
body. Words match anywhere in a word (`nummer` finds `fakturanummer`), and case is ignored. Use quotes to find a phrase:
`"order number"`.

HTML emails are indexed as the text they show. Words with a dot also match the host names of links, so `facebook.com`
finds emails that link to it, and `facebook` only those that mention it. The rest of the link addresses, images, other
headers and the contents of attachments aren't searchable.

The words a search matched are highlighted in the results and in emails opened from them. The highlighted words are in
the fragment of the email's URL (after `#`), so remove it to see the email without them. The arrows above an email go to
the next newer or older email in the search, or in the inbox if there's no search in the URL.

The index is an SQLite database with an FTS5 trigram index. It's built when the server first starts, newest emails first,
and only emails indexed so far are listed until it's done. After that, it's updated every 5 minutes with emails added
to the backup. Emails that can't be parsed are logged, and tried again when their file changes or the server restarts.

Emails stay in the index if their files disappear from the backup, e.g. because an antivirus program removed them. The
missing files are logged, and opening such an email shows what the index has: sender, recipients, subject, date,
attachment names and the first 1000 characters of the text. To remove these emails, stop the server, delete the files in
`INDEX_DIR` and start it again. That builds a new index from the backup.

The index contains the start of each email and words from the rest, so protect it like the backup.

Each search is written to the server's log, with the query, the time it took and the number of matches. Log times are in
UTC in Docker, unless you set `TZ`, e.g. `-e TZ=Europe/Copenhagen`.

## Development

`test/mailbox/` is a small Gmvault backup of made-up emails, covering attachments, embedded images, plain-text emails,
a bounce, and an email full of scripts that shouldn't run. Use it to try the app without your own mail:

    npm ci
    npm run build
    MAIL_ROOT=test/mailbox npm run dev

Run `npm run watch` alongside to rebuild the client when it changes.

The mailbox is generated by `scripts/generate-test-mail.js`. After changing that script, regenerate it with
`npm run generate-test-mail`.

### Tests

- `npm test` runs the server tests against the test mailbox.
- `npm run test:browser` runs the browser tests (rendering, sandboxing, page titles) in Chromium. Build the client
  first, and install Chromium once with `npx playwright install chromium`.
- `npm run screenshots` renders the screenshots in this README from the test mailbox, also with Chromium.
