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

## Roboti a AI agenti (tagy `bot` a `ai-agent`)

Od 18. 12. 2026, klasifikátor s důvody od 19. 12. 2026 (jen ve forku). Nic se nezahazuje:
každá návštěva se zapíše a dostane nejvýš jeden tag. `bot` reporty ve výchozím stavu skryjí,
`ai-agent` je vidět a počítá se jako návštěva. Platí pro všechny weby instance. Rešerše,
demo a důvody návrhu: `vzb-docs/bot-detection-plan.md`.

**Jedno místo:** `src/lib/bot-traffic.ts` drží seznamy, pořadí pravidel i čtení env
proměnných. `/api/send` zavolá `classifyTraffic()` u každého page view, eventu i Web Vitals
a výsledný tag přepíše tag z trackeru. Rozhoduje první pravidlo, které sedí:

| # | Pravidlo | Tag | Důvod (`traffic_reason`) |
|---|---|---|---|
| 1 | User-Agent AI agenta ze seznamu `AI_AGENT_USER_AGENTS` (`ChatGPT-User`, `Claude-User`, `Claude-Agent`, `Perplexity-User`, `Google-Agent`, `NovaAct`…) nebo hlavička `Signature-Agent` od `chatgpt.com` či `agent.bot.goog` | `ai-agent` | `ua:<název>`, `signature:<host>` |
| 2 | User-Agent robota podle knihovny `isbot` (Googlebot, GPTBot, HeadlessChrome, Lighthouse…) | `bot` | `ua:<vzor>` |
| 3 | prohlížeč hlásí automatizaci: tracker pošle `automation: true`, když je `navigator.webdriver` nebo značka PhantomJS / Nightmare | `bot` | `webdriver` |
| 4 | obrazovka `1600x1600`, `1280x1200` nebo `800x600` | `bot` | `screen` |
| 5 | mimo CZ a SK: jazyk `zh*` | `bot` | `language` |
| 6 | mimo CZ a SK: síť velkého cloudu ze seznamu `DEFAULT_BOT_ASNS` | `bot` | `asn:<číslo>` |

- Pravidla 1–4 platí všude, 5 a 6 jen mimo Česko a Slovensko (rodič na VPN s českým výstupem
  zůstane vidět). Angličtina sama o sobě signál není.
- Pravidlo 2 dřív návštěvu zahodilo (chování upstreamu) a AI agenty s ní, protože `isbot`
  chytá i `ChatGPT-User` nebo `Claude-Agent`. Teď se ukládá a je vidět, kolik robotů chodí.
- Pravidlo 3 je nejspolehlivější signál: skutečný prohlížeč `navigator.webdriver` nenastaví,
  Selenium, Puppeteer i Playwright ano. Chytí i crawlery ze sítí mimo seznam.
- Seznam sítí je **záměrně bez** Cloudflare (13335), Akamai (36183) a Fastly (54113), přes
  které chodí iCloud Private Relay a WARP, a bez M247 (9009), hlavní sítě komerčních VPN.
- User-Agent i hlavičku `Signature-Agent` jde podvrhnout a podpis se neověřuje. Proto
  pravidlo 1 návštěvu jen označí, nic neschovává.
- Co klasifikátor nepozná: agenta v prohlížeči uživatele (Claude in Chrome, Comet, Atlas) –
  ten se správně počítá jako člověk – a maskovaný crawler bez příznaku automatizace ze sítě
  mimo seznam.

**Důvod a síť u návštěvy.** Při založení návštěvy se k ní uloží vlastnosti (v detailu
návštěvy a v „Session properties“, dá se podle nich filtrovat):

- `traffic_reason`: proč dostala tag;
- `asn`: číslo sítě (ne IP adresa) u každé návštěvy mimo CZ a SK a u každé označené.
  U neoznačených návštěv z Česka a Slovenska se síť nezjišťuje.

Podle `asn` u neoznačených zahraničních návštěv se ladí seznam sítí (fáze 4 plánu).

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
| `DISABLE_BOT_TAGGING` | Nouzový vypínač: žádné tagy, roboty hlášené v User-Agentu zase zahazuje jako upstream. |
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

## Návštěvy z AI asistentů (kanál `llm`)

Člověk, který klikne na odkaz v odpovědi AI, je běžná návštěva. Umami ji v přehledu kanálů
zařadí do „AI“ (`llm`) podle seznamu `LLM_DOMAINS` v `src/lib/constants.ts`. Fork navíc
kontroluje i `utm_source`, protože ChatGPT odkazující doménu většinou nepošle a značí proklik
jen `utm_source=chatgpt.com`; upstream je počítal jako přímé návštěvy (19. 12. 2026: 61
návštěvníků s UTM, v kanálu AI jen 8). Naše placené kampaně (`utm_medium=paid`) zůstávají
v placených reklamách, protože to pravidlo je dřív.

Jak se asistenti identifikují (rešerše 20. 12. 2026):

| Asistent | Značka prokliku | Jistota |
|---|---|---|
| ChatGPT | `utm_source=chatgpt.com`, odkazující doména `chatgpt.com` jen někdy; aplikace bez odkazu | OpenAI to dokumentovalo (Publishers FAQ) |
| Perplexity | odkazující doména `www.perplexity.ai`, bez UTM | měření třetích stran |
| Gemini | odkazující doména `gemini.google.com`; aplikace většinou bez odkazu (= přímá návštěva) | měření třetích stran |
| Google AI Overviews, AI Mode | `google.com` stejně jako organické hledání; `googsrc=ai-uk` jen pro Británii | Google, nejde oddělit, jen v Search Console (Generative AI report) |
| Claude | odkazující doména `claude.ai` jen někdy | měření třetích stran |
| Copilot, Grok, DeepSeek, Mistral, Meta AI | domény v seznamu preventivně, výrobci nic nedokumentují | neověřeno |

Dotaz, na který se uživatel AI ptal, žádný asistent na web neposílá. Prokliky z mobilních
aplikací přicházejí většinou bez značky a skončí jako přímé návštěvy, takže kanál AI je
spodní odhad.

AI agenti, kteří web procházejí sami (`Claude-Agent`, `Google-Agent`, ChatGPT agent), jsou
jiná věc: tag `ai-agent` (viz Roboti a AI agenti).

**Segmenty** (na všech třech webech, vytvořené přes API 20. 12. 2026):

- „Z AI asistentů (proklik z ChatGPT, Gemini, Perplexity…)“: odkazující doména **nebo**
  `utm_source` odpovídá asistentovi (regulární výraz, „kterýkoli filtr“). Fork drží to
  „nebo“ jen uvnitř segmentu (`segmentAnyKeys` v `getQueryFilters` a `getFilterQuery`), takže
  další filtr (např. Česko) segment zúží. V upstreamu by se s ním spojil přes „nebo“.
- „AI agenti (prohlížejí web za uživatele)“: tag `ai-agent`.

Segment vybereš v liště filtrů u přehledu, funnelů, cílů i cest.

Při merge z upstreamu hlídat `or … utm_source … LLM_DOMAINS` v `getChannelMetrics`,
`getChannelExpandedMetrics` a `revenue/getRevenueMetrics` (Postgres i ClickHouse větev) a `segmentAnyKeys` v `src/lib/request.ts`, `prisma.ts` a `clickhouse.ts`.

**Testy** (GitHub CI neběží, pouští se lokálně před merge):

```bash
pnpm test                                   # Vitest: pravidla, příjem dat, tracker, filtr
pnpm build:geo                              # ASN databáze pro pravidlo podle sítě
PLAYWRIGHT_BASE_URL=http://localhost:3000 UMAMI_PASSWORD=<heslo admina> \
  pnpm exec playwright test tests/e2e/bot-traffic.spec.ts --project=chromium --trace off
```

`tests/e2e/bot-traffic.spec.ts` otevře skutečným prohlížečem stránku s trackerem proti
lokálnímu Umami (Postgres + `pnpm dev`) a přes API ověří tag, důvod a síť u 16 návštěv: lidé
(Chromium bez příznaku automatizace), roboti (výchozí Playwright s `navigator.webdriver`,
headless User-Agent, farma, cloud) a AI agenti. Poslední test projde čip Roboti v rozhraní.
Když Playwright nemá vlastní prohlížeč, cestu k Chromiu dá `E2E_CHROMIUM_PATH`.

**Při merge z upstreamu** hlídat: `getQueryFilters` (výchozí filtr), `FilterBar` (čip Roboti), `getFilterQuery`
v `src/lib/prisma.ts` a `src/lib/clickhouse.ts` (`hideBots` = vždy AND), `botQuery`
v `getActiveVisitors` a `getWebsiteListCharts`, `classifyTraffic` a zápis `traffic_reason` / `asn` v `/api/send` (upstream tam má jen `isbot` a `beep: boop`), pole `automation` v `src/tracker/index.ts` a v `request-schema.ts`, migrace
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
