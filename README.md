# Twitter Translator Embed Service v2

To jest nowa architektura: bot Discord + własny serwis linków typu FxTwitter/Embedded.

## Jak działa

1. Ktoś wrzuca link z X/Twittera.
2. Bot usuwa oryginalną wiadomość.
3. Bot wysyła link do Twojego serwisu, np.:
   `https://twoj-render.onrender.com/x/user/status/123`
4. Discord sam rozwija kartę z OpenGraph.

## Pliki do GitHuba

Wrzuć:

- `src`
- `package.json`
- `.env.example`
- `.gitignore`
- `README.md`

Nie wrzucaj:

- `.env`
- `node_modules`
- `download`
- `.DS_Store`

## Render env

W Renderze ustaw:

```env
DISCORD_TOKEN=twój_token_bota
SELF_BASE_URL=https://twoja-usluga.onrender.com
TARGET_LANG=pl
IGNORE_LANGS=en,pl
DELETE_ORIGINAL_MESSAGE=true
DEEPL_API_KEY=
SHOW_RAW_LINK=true
PORT=10000
```

`SELF_BASE_URL` musi być publicznym adresem Twojego Rendera.

## Komendy Render

Build Command:

```bash
npm install
```

Start Command:

```bash
npm start
```

## DeepL

Jeżeli masz prawdziwy klucz DeepL, wklej go w `DEEPL_API_KEY`.
Jeżeli nie masz, zostaw puste — bot użyje awaryjnego tłumacza.
