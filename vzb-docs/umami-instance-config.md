# Konfigurace instance Umami (`vzb-umami`)

Env proměnné Vercel projektu **`vzb-umami`** — co je nastavené, co má být nastavené a proč.
**Hodnoty tady nejsou**, jen názvy a význam. Zdroj pravdy zůstává Vercel dashboard;
tenhle soubor existuje proto, aby se nastavení dalo zrekonstruovat a aby se nediskutovalo
o věcech, které už jednou stály čas.

Ověřeno proti kódu na `master` @ `ca661c705` (v3.3.1) a proti živé instanci 2026-09-09.

---

## Databáze

| Proměnná | Poznámka |
|---|---|
| `DATABASE_URL` | Supabase **transaction pooler**, port 6543. Musí končit `?schema=analytics`. |
| `DIRECT_DATABASE_URL` | Supabase **session pooler**, port 5432. Taky `?schema=analytics`. |

`scripts/check-db.js:74` prohodí `DIRECT_DATABASE_URL` do `DATABASE_URL` pro podproces
`prisma migrate deploy`. Prisma 7 tady jede přes driver adapter, takže `datasource db`
v `prisma/schema.prisma` **záměrně nemá** `url` ani `directUrl` — URL přichází
z `prisma.config.ts`. **Nepřidávat je tam.**

---

## Tracker

| Proměnná | Hodnota | Proč |
|---|---|---|
| `TRACKER_SCRIPT_NAME` | `stats.js` | **Včetně přípony.** `next.config.ts:186` skládá rewrite jako `/${name}` a `.js` nedoplňuje. Přejmenování jen **přidává alias** — `/script.js` zůstává funkční. |
| `COLLECT_API_ENDPOINT` | **nikdy nenastavovat** | Weby mají `/s/api/send → /api/send` natvrdo v rewrites. Přejmenování endpointu zabije beacon tiše. |

Ověřeno: `/stats.js` i `/script.js` vrací 200, 4733 B, `cache-control: public, max-age=86400`.

---

## Vyloučení interního provozu

| Proměnná | Poznámka |
|---|---|
| `IGNORE_IP` | Seznam IP nebo CIDR oddělený čárkami. Čte `hasBlockedIp` (`src/lib/detect.ts`), odmítá události na `/api/send` s **403**. |
| `CLIENT_IP_HEADER` | **Nastavit na `x-real-ip`.** Viz níže — bez toho jde `IGNORE_IP` obejít. |

### `CLIENT_IP_HEADER=x-real-ip` — ověřená mitigace

`src/lib/ip.ts:5` má seznam `IP_ADDRESS_HEADERS` a **`true-client-ip` je v něm první**.
Vercel tuhle hlavičku nenastavuje ani nestriptuje, takže hodnota od volajícího vyhraje.
Endpoint `/api/send` je přitom `skipAuth: true` a `websiteId` je veřejné (je v HTML).

Změřeno 2026-09-09 nemutující sondou (`type:"identify"` bez `id` i `data` nic nezapisuje),
oběma cestami — přímo na instanci i přes proxy `/s/` na hlavním webu:

| Hlavička v requestu | Přímo na Umami | Přes `/s/` proxy |
|---|---|---|
| *(žádná)* | 403 | 403 |
| `x-forwarded-for: 8.8.8.8` | 403 | — |
| `x-vercel-forwarded-for: 8.8.8.8` | 403 | — |
| `x-real-ip: 8.8.8.8` | 403 | 403 |
| **`true-client-ip: 8.8.8.8`** | **200** | **200** |

`403` znamená, že Umami správně poznalo moji (blokovanou) IP. `200` znamená, že hodnota
z hlavičky přebila zjištění IP.

**Závěr: `true-client-ip` je jediný podvrhnutelný nosič — a funguje i přes veřejnou
proxy měřeného webu.** Kdokoli může obejít `IGNORE_IP` a vybrat si, pod jakou IP,
lokalitou a session se událost zapíše.

Oprava: `getIpAddress` (`src/lib/ip.ts:76-80`) při nastaveném `CLIENT_IP_HEADER` čte
**jen** tuhle hlavičku a seznam přeskočí. Správná hodnota je **`x-real-ip`**:

- **Není podvrhnutelná** — Vercel ji přepisuje (ověřeno oběma cestami, obojí 403).
- **Přežije proxy `/s/`** a nese IP návštěvníka, ne originu. To je klíčové a není to
  samozřejmé — viz níže.

> ⚠️ **`x-vercel-forwarded-for` použít NELZE**, i když se to nabízí jako „platformní,
> tedy nejbezpečnější". Na deploymentu Umami je to IP **měřeného webu**, ne návštěvníka,
> takže by se **všichni návštěvníci slili do jedné session**. Tahle varianta byla
> v dřívější verzi tohoto dokumentu doporučena omylem.

**Neruší to serverové odesílání událostí** — `payload.ip` má přednost před `getIpAddress`
úplně (`src/lib/detect.ts:131`).

**Zbytkové riziko:** `getIpAddress` použije vlastní hlavičku jen když je přítomná
(`ip.ts:78`); jinak propadne na původní seznam. Na Vercelu je `x-real-ip` nastavená vždy,
takže se to v praxi nestane — ale ta cesta v kódu existuje.

**Po nastavení ověřit:** `true-client-ip: 8.8.8.8` má nově vracet **403**, a request
bez hlaviček musí vracet **403** dál (kdyby vrátil 200, mitigace rozbila rozpoznání IP
a je potřeba ji okamžitě vrátit).

### Jak se IP dostane přes proxy `/s/` — a proč to je jinak, než říká dokumentace

Vercel dokumentuje, že `x-forwarded-for` i `x-real-ip` **přepisuje** a externí IP
nepředává. Z toho by plynulo, že přes rewrite `/s/api/send → <umami>/api/send` uvidí Umami
IP originu hlavního webu a všechny klientské session se slijí do jedné.

**Měření to vyvrací.** Beacon přes proxy vrací `403` s tělem
`{"error":{"message":"Forbidden","code":"forbidden","status":403}}` — což je formát
odpovědi Umami a `forbidden()` je v `src/app/api/send/route.ts:147` **jediné** místo,
které ho vrací. Umami tedy moji skutečnou IP vidí.

Vysvětlení: Next.js rewrite předává hlavičky příchozího requestu dál **beze změny**
(ověřeno tím, že přes proxy prošel i podvržený `true-client-ip`), a Vercel na cílovém
deploymentu je nepřepisuje. Umami tak čte hlavičky, které nastavil edge **hlavního webu**
— tedy s IP návštěvníka.

Praktický důsledek: **věrohodná geografie v dashboardu není důkaz, že přeposílání IP
funguje.** `getLocation` se vrací na první provider hlavičce (`cf-ipcountry`
před `x-vercel-ip-country`, `src/lib/detect.ts:24-33`) nezávisle na tom, jakou IP se
hashuje session. Kontrolní metrika je **poměr sessions k pageviews**, ne mapa.

---

## Geolokace

| Proměnná | Poznámka |
|---|---|
| `BUILD_GEO` | Ve Vercelu nastavená od 2026-09-09 (Production + Preview). Potřeba, jakmile se posílá `payload.ip`. |

`scripts/build-geo.js:17`: *„Vercel environment detected. Skipping geo setup."* — na Vercelu
se GeoLite2 **nestahuje**, pokud `BUILD_GEO` není nastavené.

Dokud tracker běží jen v prohlížeči, nevadí to: `payload.ip` se neposílá, takže
`getLocation` čte geo z Vercel hlaviček (`x-vercel-ip-country` a spol.) a k databázi se
nikdy nedostane.

Jakmile ale serverová vrstva pošle `payload.ip`, `getLocation` dostane `skipHeaders: true`,
hlavičky přeskočí a spadne na databázový lookup. **Bez `BUILD_GEO` tam žádná databáze není.**

Do commitu `57f733070` v tomhle repu to znamenalo **HTTP 500 na každou takovou událost**
(a protože se reader cachuje v `globalThis`, i na všechny další). Ověřeno na živé instanci.
Oprava v `src/lib/detect.ts` z toho udělala degradaci místo výpadku — chybějící databáze
se jednou zaloguje a událost se uloží bez geolokace.

**Takže:** `BUILD_GEO=1` je pro server-side měření potřeba, aby geolokace vůbec vznikla,
ale už není potřeba k tomu, aby to nespadlo. GeoLite2-City je 32 MB komprimovaně —
při zapínání ověřit velikost build artefaktu proti limitu Vercel funkce.

Od v3.5.0 stahuje `scripts/build-geo.js` při buildu navíc **GeoLite2-ASN** (bez
`MAXMIND_LICENSE_KEY` z GitHub redistribuce, ~9 MB). Je volitelná: když stažení selže, build jen
zaloguje varování. Fork ji stahuje **i na Vercelu bez `BUILD_GEO`** (GeoLite2-City tam dál
ne) a `next.config.ts` (`outputFileTracingIncludes`) ji přibalí k funkcím `/api/send` a `/api/batch` (ta volá `/api/send` uvnitř).
Potřebuje ji označování robotů podle sítě (viz Roboti) a `IGNORE_ASN`.

**Stav k 18. 12. 2026:** produkční build `vzb-umami` stáhl GeoLite2-City i GeoLite2-ASN
(„Saved geo database“ v build logu), takže `BUILD_GEO` je na projektu nastavené.

Alternativy, které **nefungují**:

- Přeposílat Vercel geo hlavičky ze serverové vrstvy — Vercel je na příchozím requestu
  přepíše podle IP **našeho serveru**, takže by všechno bylo z Frankfurtu.
- `x-umami-client-country` / `-region` / `-city` — `src/lib/detect.ts:14` je čte
  **jen v `CLOUD_MODE`**, což self-hosted instance nemá.

---

## Roboti (tag `bot`)

Od 18. 12. 2026 (jen ve forku). Roboti, které nepozná `isbot()` podle User-Agentu, se
**zapisují dál**, ale jejich události dostanou tag `bot` a reporty je ve výchozím stavu
skryjí. Platí pro všechny weby instance (hlavní web, hry, Ajťácká akademie).

**Pravidla při příjmu** (`src/lib/bot-traffic.ts`, volá `src/app/api/send/route.ts`
u page view, eventů i Web Vitals; tag z trackeru přepíše):

| Pravidlo | Proč |
|---|---|
| obrazovka `1600x1600`, `1280x1200` nebo `800x600` | Headless prohlížeče a farmy. Za 18. 11. – 18. 12. 2026 na hlavním webu 201 návštěv (1600x1600 = 123 z Číny, Zhengzhou), z ČR jen 7 a všechny 800x600 anglicky. |
| jazyk `zh*` a země mimo CZ a SK | 227 návštěv s náhodnými obrazovkami. Čínsky mluvící návštěvník z ČR zůstává. |
| síť velkého cloudu (ASN) a země mimo CZ a SK | Datacentra (AWS, Google Cloud, Azure, Hetzner, OVH, DigitalOcean, Alibaba, Tencent…), seznam `DEFAULT_BOT_ASNS`. **Záměrně bez** Cloudflare (13335), Akamai (36183) a Fastly (54113), přes které chodí iCloud Private Relay a WARP, a bez M247 (9009), hlavní sítě komerčních VPN. |

Návštěvy z ČR a SR se podle jazyka ani sítě neoznačují nikdy (rodič na VPN s českým
výstupem zůstane vidět); platí pro ně jen pravidlo obrazovky. Angličtina sama o sobě signál
není: 231 návštěvníků z ČR má prohlížeč v angličtině. Riziko, které zbývá: rodič z ČR na VPN
s výstupem v cizině v síti cloudu. Data se neztratí, jen jsou skrytá (viz níž).

**Výchozí skrytí** (`getQueryFilters` v `src/lib/request.ts`): každý dotaz na web bez
filtru Tag dostane `Tag ≠ bot` (NULL-safe, takže události bez tagu zůstávají). Drží se
i v režimu „kterýkoli filtr“ (`match=any`), nejde do OR s ostatními. Týká se dashboardu,
reportů (funnely, cíle, cesty, retence), sdílených odkazů, API i MCP. Počet aktuálních
návštěvníků (`getActiveVisitors`) a grafy v seznamu webů (`getWebsiteListCharts`) filtr
nepoužívají, proto mají vlastní podmínku se stejným `SHOW_BOT_TRAFFIC`.

**Čip „Roboti“ v liště filtrů** je u každého webu vidět vždy a ukazuje, co dotazy právě
dělají: `skryti` (výchozí), `zahrnuti`, `jen roboti`, nebo `podle filtru štítku`. Přepíná se
kliknutím. Stav počítá `getBotFilterMode` v `src/lib/bot-filter.ts`, kterou používá server
(`applyBotFilter` v `src/lib/request.ts`) i rozhraní (`FilterBar`), takže se nemůžou rozejít.

**Jak vidět roboty nebo všechno** (čip, adresa, API i MCP používají stejný parametr `tag`):

- jen roboti: `tag=bot` (nebo `tag=eq.bot`);
- všechno včetně robotů: `tag=*`; hodnota se do SQL neposílá, jen vypne výchozí skrytí;
- jakýkoli jiný filtr na štítek (i uložený v segmentu) rozhoduje sám a výchozí skrytí vypne.

| Proměnná | Poznámka |
|---|---|
| `DISABLE_BOT_TAGGING` | Nenastavovat. Vypne označování při příjmu (výchozí skrytí dál platí pro už označená data). |
| `SHOW_BOT_TRAFFIC` | Nenastavovat. Vypne výchozí skrytí v reportech, roboti se zase započítají. |
| `BOT_ASN` | Nenastavené = výchozí seznam cloudů. Vlastní seznam čísel sítí oddělený čárkami (`16509, AS24940`) výchozí **nahradí**. Prázdná hodnota pravidlo podle sítě vypne. |

**Zpětné označení historie** udělala 19. 12. 2026 datová migrace
`prisma/migrations/27_vzb_bot_tag_backfill` (jen ve forku). Pustil ji produkční build přes
`check:db` pod `umami_app`, který tabulky vlastní. Uživatel `postgres` v Supabase SQL editoru je
smí jen číst (`permission denied for table website_event`) a `umami_app` si propůjčit nesmí.
Pravidlo podle sítě zpětně nejde, IP adresy se neukládají. SQL níž je pro ruční kontrolu nebo
opakování pod `umami_app` (třeba `psql` s `DIRECT_DATABASE_URL` bez `?schema=analytics`).

```sql
-- 1) Náhled: kolik událostí a návštěv se na kterém webu označí
select s.website_id,
       count(*) as events,
       count(distinct e.session_id) as sessions
from analytics.website_event e
join analytics.session s on s.session_id = e.session_id
where coalesce(e.tag, '') <> 'bot'
  and (s.screen in ('1600x1600', '1280x1200', '800x600')
       or (lower(s.language) like 'zh%' and upper(coalesce(s.country, '')) not in ('CZ', 'SK')))
group by s.website_id;

-- 2) Označení (stejná pravidla jako při příjmu, bez sítí)
update analytics.website_event e
set tag = 'bot'
from analytics.session s
where s.session_id = e.session_id
  and coalesce(e.tag, '') <> 'bot'
  and (s.screen in ('1600x1600', '1280x1200', '800x600')
       or (lower(s.language) like 'zh%' and upper(coalesce(s.country, '')) not in ('CZ', 'SK')));
```

Vrácení: `update analytics.website_event set tag = null where tag = 'bot';` (žádný web
dnes tagy z trackeru nepoužívá, `metrics?type=tag` vrací prázdno).

**Při merge z upstreamu** hlídat: `getQueryFilters` (výchozí filtr), `FilterBar` (čip Roboti), `getFilterQuery`
v `src/lib/prisma.ts` a `src/lib/clickhouse.ts` (`hideBots` = vždy AND), `botQuery`
v `getActiveVisitors` a `getWebsiteListCharts`, `tag: botTag` v `/api/send`, migrace
`27_vzb_bot_tag_backfill` (upstreamová `28_*` se seřadí až za ni),
`scripts/build-geo.js` (ASN i na Vercelu) a `outputFileTracingIncludes`.

---

## Ostatní

| Proměnná | Poznámka |
|---|---|
| `APP_SECRET` | **Povinná od v3.5.0**, bez ní instance nenaběhne (`src/lib/app-secret.ts`). Vstupuje do `secret()`, a tím do `uuid()` → `sessionId`. **Neměnit:** nová hodnota rozseká všechny session a odhlásí uživatele. |
| `SALT_ROTATION` | Nastaveno `month`. Ovlivňuje `sessionId = uuid(sourceId, ip, userAgent, salt)`. Změna rozseká historické session. Od v3.5.0 bere `day`/`daily`, `week`/`weekly`, `month`/`monthly`; **jakýkoli jiný řetězec = pevná sůl bez rotace** (dřív spadl na měsíc). |
| `ENABLE_CLIENT_SALT` | **Nenastavovat.** Od v3.5.0 by dovolila trackeru (`data-salt` nebo `data-salt-rotation`) přimíchat do soli vlastní hodnotu a session dál dělit. |
| `IGNORE_ASN` | Volitelné, od v3.5.0. Čárkami oddělená čísla sítí (`45102, AS132203`), jejichž provoz se **vůbec nezapisuje**. Potřebuje GeoLite2-ASN z buildu (viz Geolokace). Pro roboty radši `BOT_ASN` (viz Roboti): data zůstanou. |
| `FEATURE_FLAGS` | Nenastavené. Od v3.5.0 čárkami oddělený seznam experimentálních funkcí upstreamu. |
| `DISABLE_BOT_CHECK` | **Nenastavovat.** Vypnulo by `isbot()` filtr v `route.ts:142`. |
| `REMOVE_TRAILING_SLASH` | Volitelné. Root `/` se nikdy nestripuje. |
| `SKIP_DB_CHECK` | Jen pro build bez živé databáze (CI). Ne v produkci. |
| `CLICKHOUSE_URL`, `KAFKA_URL`, `REDIS_URL` | Nenastavené — instance běží relational-only. |

Veřejný stav instance se dá kdykoli ověřit bez přihlášení:

```bash
curl -s https://analytics.vzdelanibudoucnosti.cz/api/heartbeat
curl -s https://analytics.vzdelanibudoucnosti.cz/api/config
```

`/api/config` k 2026-09-09 vrací:
`{"cloudMode":false,"privateMode":false,"sessionDeletionEnabled":true,"telemetryDisabled":true,"trackerScriptName":"stats.js","updatesDisabled":false}`

---

## MCP (od v3.4.0)

Oficiální MCP server ([docs](https://docs.umami.is/docs/mcp)) běží přímo v instanci na
`https://analytics.vzdelanibudoucnosti.cz/mcp`. Jen čte, jde přes stejné API a oprávnění
jako API klíč, do DB nesahá.

| Proměnná | Hodnota | Proč |
|---|---|---|
| `MCP_ENABLED` | `1` | Bez ní `/mcp` vrací 404 (`src/app/mcp/route.ts`). Jiná hodnota než `1` (ani `true`) to nezapne. |

Přístup = API klíč (`umami_…`) z **Settings → API keys** uživatele, pod kterým AI čte.
Doporučení: samostatný uživatel s rolí **view-only**, přidaný jen k webům, které má AI vidět.
Odpojení = smazat klíč. Klíč se ukáže jen jednou a do repa ani Vercelu nepatří.

Připojení klientů (Claude Code, Cursor) popisuje repo webu:
`docs/agenti/umami-mcp.md`.

---

## Upgrade z upstreamu

Fork drží vlastní commity (tracker, docs, `packages/analytics`), proto se upstream
**merguje**, ne rebasuje: `git fetch upstream --tags && git merge vX.Y.Z`.

- **`pnpm-workspace.yaml`**: vyloučený je jen `!packages/analytics`. Od v3.4.0 jsou
  `packages/api-client` a `packages/mcp` workspace závislosti aplikace — širší `!packages/**`
  rozbije `pnpm install`.
- **`src/tracker/index.ts`**: náš odklad page view u prerenderované stránky (`bootstrap`
  + `prerenderingchange`) musí merge přežít. Ověření: `grep prerenderingchange public/script.js`
  po `pnpm build:tracker`.
- **Vercel**: od v3.4.0 `vercel.json` instaluje přes `npx pnpm@12.3.4` (`engines.pnpm`).
  Migrace (`prisma/migrations`) pouští build sám přes `check:db`.
- **Měření**: `/api/send`, `/stats.js` i `/script.js` zůstávají. `sessionId` od v3.4.0 bere
  i `distinctId`, prázdný ho ale nemění (`src/lib/crypto.test.ts`), takže session
  anonymních návštěv po nasazení nenavazují znovu.
- **Prerender guard** hlídá od v3.5.1 test `src/tracker/prerender.test.ts` (jen ve forku,
  vlastní soubor, aby ho merge nepřepsal). Upstreamový test `records LCP and FCP relative
  to activation for a prerendered page` v `src/tracker/index.test.ts` má upravené pořadí:
  navigační záznam přichází až po aktivaci, protože naše observery vznikají až po ní
  (v prohlížeči ho doručí `buffered: true`).
- **`src/lib/detect.ts`**: naše ochrana proti chybějící GeoLite2-City (`MAXMIND_UNAVAILABLE`)
  žije vedle upstreamového ASN readeru (`MAXMIND_ASN`). Při konfliktu zachovat obojí.
- **CI forku** (`.github/workflows/ci-fork.yml`): verze pnpm musí odpovídat `engines.pnpm`
  v `package.json`, jinak install spadne na `ERR_PNPM_UNSUPPORTED_ENGINE` (tak CI padalo
  od merge v3.4.1 do v3.5.1). Před testy běží `pnpm build:packages` jako v upstreamovém `ci.yml`.
- **Env před nasazením**: projít nové povinné proměnné v release notes. v3.5.0 vyžaduje
  `APP_SECRET` (viz Ostatní).

---

## Jak bezpečně sondovat produkci

Při ladění měření je potřeba rozlišit „endpoint nefunguje" od „moje IP je blokovaná".
Použij `type:"identify"` **bez `id` a bez `data`** — projde autentizací webu, detekcí
klienta, bot filtrem i `IGNORE_IP`, ale **nic nezapíše** (`src/app/api/send/route.ts:308-344`
obě větve přeskočí).

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  -X POST https://analytics.vzdelanibudoucnosti.cz/api/send \
  -H 'content-type: application/json' \
  -H 'user-agent: Mozilla/5.0 …' \
  -d '{"type":"identify","payload":{"website":"<websiteId>"}}'
```

| Kód | Význam |
|---|---|
| `200` | endpoint i websiteId v pořádku, IP není blokovaná |
| `403` | `IGNORE_IP` — z téhle sítě se nic nezapíše, **není to chyba** |
| `400` | websiteId neexistuje, nebo je payload špatně |
| `500` | serverová chyba — např. chybějící geo databáze u `payload.ip` (viz výše) |

`websiteId` je veřejná hodnota, dá se přečíst z HTML nebo JS bundlu měřeného webu.
