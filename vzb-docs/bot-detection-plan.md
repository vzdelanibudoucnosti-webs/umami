# Detekce robotů v našem Umami: rešerše, demo a plán

Stav k 19. 12. 2026: fáze 0–3 jsou nasazené, fáze 4 čeká na týden dat. Cíl: v reportech vidět lidi a AI agenty, kteří jednají za člověka, a
roboty mít schované, ale dohledatelné. Nic neodfiltrovat naslepo a mít pravidla i nastavení
na jednom místě v kódu.

## 1. Co dělají ostatní

Ověřeno v dokumentaci a zdrojovém kódu (odkazy u každého řádku).

| Systém | Podle čeho pozná robota | Co s ním udělá | Dá se nastavit |
| --- | --- | --- | --- |
| [Umami 3.5.1](https://github.com/umami-software/umami/blob/master/src/app/api/send/route.ts) | jen User-Agent (knihovna `isbot`), volitelně seznam IP a sítí (`IGNORE_IP`, `IGNORE_ASN`) | zahodí, nikde není vidět kolik | jen env proměnné |
| [Plausible](https://plausible.io/docs/bot-traffic-filtering) | `navigator.webdriver` a podobné příznaky v prohlížeči, User-Agent, asi 40 tisíc rozsahů datacenter, spam, vzorce chování | zahodí | ne |
| [Fathom](https://usefathom.com/docs/features/bot-detection) | User-Agent, IP datacenter, prázdný User-Agent | zahodí, ale ukazuje počty podle důvodu | vypínač na web |
| [Simple Analytics](https://docs.simpleanalytics.com/robot-blocking) | User-Agent, `webdriver`, volitelně IP cloudů | v rozšířeném režimu jen označí | vypínač |
| [GoatCounter](https://github.com/arp242/isbot/blob/master/isbot.go) | hlavičky, User-Agent, rozsahy cloudů, kódy z prohlížeče (`webdriver`, Selenium, Phantom) | uloží zvlášť i s důvodem | – |
| [PostHog](https://posthog.com/docs/web-analytics/bot-detection.md) | User-Agent, IP, velikost obrazovky; třídy Regular, AI Agent, Bot, Automation | označí při dotazu, nezahazuje | až 50 vlastních pravidel |
| [Google Analytics 4](https://support.google.com/analytics/answer/9888366) | seznam IAB a vlastní výzkum | zahodí, nejde vypnout ani zjistit kolik | ne |
| [Vercel Web Analytics](https://vercel.com/docs/analytics) | jen User-Agent | zahodí | ne |
| [Vercel Firewall a BotID](https://vercel.com/docs/bot-management) | TLS a protokol, ověření identity, neviditelná výzva v prohlížeči | Log / Challenge / Deny, kategorie v hlavičkách | po sadách pravidel |
| [Cloudflare](https://developers.cloudflare.com/bots/concepts/bot-score/) | skóre 1–99 ze strojového učení, heuristik a JS, otisky TLS, podpisy Web Bot Auth | skóre jako pole, rozhoduje pravidlo | plně |
| [AWS WAF Bot Control](https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-bot.html) | User-Agent, datacentra, otisk prohlížeče, strojové učení | vždy označí štítkem, blokuje jen neověřené | po pravidlech |

Na čem se obor shoduje:

1. **Označovat, nezahazovat.** Syrová data zůstanou i s důvodem, filtr jde kdykoli vrátit.
2. **Vrstvit signály.** Natvrdo vylučovat jen podle jistých signálů: robot se sám hlásí v
   User-Agentu, nebo prohlížeč hlásí `navigator.webdriver`.
3. **Síť datacentra je slabý signál.** Každý, kdo ji používá, řeší výjimky pro VPN a
   soukromé přenosy (iCloud Private Relay, Cloudflare WARP) a přiznává falešné zásahy.
4. **Třídit podle záměru.** Vercel, AWS i Cloudflare oddělují crawlery (sbírají data pro
   provozovatele) od asistentů a agentů (jednají na pokyn uživatele).
5. **Ukázat, co se odfiltrovalo.** Vzor je Fathom (počty podle důvodu), špatný příklad GA4.
6. **Nejdřív jen logovat, pak vynucovat** (doporučuje Vercel i AWS).

## 2. AI agenti

Oficiální zdroje: [OpenAI](https://developers.openai.com/api/docs/bots),
[OpenAI agent](https://developers.openai.com/commerce/agent-access),
[Anthropic](https://support.claude.com/en/articles/8896518),
[Claude-Agent](https://support.claude.com/en/articles/18234133),
[Perplexity](https://docs.perplexity.ai/guides/bots),
[Google-Agent](https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent).

| Druh | Příklady | Spustí náš tracker? | Jak se pozná | Kam patří |
| --- | --- | --- | --- | --- |
| Crawler pro trénink a index | GPTBot, ClaudeBot, PerplexityBot, Googlebot, Applebot | většinou ne (jen stahují HTML); Googlebot a Applebot ano | User-Agent | robot |
| Načtení stránky na pokyn uživatele | ChatGPT-User, Claude-User, Perplexity-User, MistralAI-User | spíš ne (dokumentace to neříká) | User-Agent | AI agent |
| Agent s prohlížečem v cloudu | Claude-Agent, Google-Agent, ChatGPT agent, Nova Act | ano, z IP datacentra | User-Agent `Claude-Agent`, `Google-Agent`, `NovaAct`; ChatGPT agent jen hlavičkou `Signature-Agent: "https://chatgpt.com"` | AI agent |
| Agent v prohlížeči uživatele | Claude in Chrome, Comet, Atlas, Gemini v Chromu | ano, z domácí IP | nijak, vypadá jako člověk | člověk |
| Maskovaná automatizace | Browserbase, Browser Use, Skyvern | ano | záměrně nijak | nerozlišitelné |

Nejistoty, které rešerše nevyřešila: jestli ChatGPT agent podepisuje i požadavek trackeru
(hlavička `Signature-Agent` se nedá bez podpisu ověřit) a jestli agenti v cloudu hlásí
`navigator.webdriver`. Proto první týden sbíráme důvody a rozhodujeme podle dat (fáze 4).

## 3. Demo: co dnešní pravidla dělají

Lokální Umami (větev `master`, Postgres 16), stránka s trackerem, návštěvy přes Playwright s
podvrženou IP a zemí. Každý řádek je jedna návštěva.

| Návštěva | Výsledek dnes | Správně? |
| --- | --- | --- |
| Člověk z Česka, počítač a mobil | viditelná | ano |
| Čech v Německu | viditelná | ano |
| Farma 1600×1600, čínština | `bot` | ano |
| Crawler z Amazonu s User-Agentem Chromu | `bot` | ano |
| Crawler z datacentra mimo seznam, `webdriver` zapnutý | **viditelná** | ne |
| Headless Chrome s výchozím User-Agentem | zahozená, neuloží se | má se uložit jako robot |
| Googlebot při vykreslení stránky | zahozená | má se uložit jako robot |
| ChatGPT-User | **zahozená** | ne, je to AI agent |
| Claude-Agent (prohlížeč v cloudu) | **zahozená** | ne |
| Google-Agent | **zahozená** | ne |
| ChatGPT agent (User-Agent Chromu, IP Azure, podpis) | **`bot`, schovaná** | ne |

Dvě chyby jdou tedy proti tomu, co chceme: AI agenty buď zahazuje vestavěná kontrola Umami
(`isbot` chytá vzor `-User/` a slovo `Agent`), nebo je schová pravidlo podle sítě. A crawler
se zapnutým `webdriver` z neznámé sítě projde, i když to prohlížeč sám přiznává.

Na produkci to sedí: za 30 dní je na homepage 291 návštěvníků mimo Česko se stejným otiskem
(Windows 10, Chrome, 1920×1080, angličtina, bez zdroje, jedna stránka) z měst s datacentry.
Pravidlo podle sítě od nasazení neoznačilo nic.

## 4. Návrh: jeden klasifikátor, tři třídy

Všechno v `src/lib/bot-traffic.ts`: seznamy, pořadí pravidel i čtení env proměnných.
`/api/send` jen zavolá `classifyTraffic()` a uloží výsledek.

| Pořadí | Pravidlo | Třída (`tag`) | Důvod |
| --- | --- | --- | --- |
| 1 | User-Agent AI agenta (`ChatGPT-User`, `Claude-User`, `Claude-Agent`, `Perplexity-User`, `Google-Agent`, `GoogleAgent-Mariner`, `NovaAct`, `MistralAI-User`, `Amzn-User`, `meta-externalfetcher`) nebo hlavička `Signature-Agent` | `ai-agent` | `ua:<název>` / `signature` |
| 2 | User-Agent robota podle `isbot` | `bot` | `ua` |
| 3 | prohlížeč hlásí automatizaci (`navigator.webdriver`, Phantom, Nightmare), posílá tracker | `bot` | `webdriver` |
| 4 | obrazovka `1600x1600`, `1280x1200`, `800x600` | `bot` | `screen` |
| 5 | mimo CZ a SK: jazyk `zh*` | `bot` | `language` |
| 6 | mimo CZ a SK: síť ze seznamu cloudů | `bot` | `asn` |
| – | jinak | bez tagu | – |

- **`bot`** je ve všech reportech ve výchozím stavu schovaný. **`ai-agent`** je vidět a
  počítá se jako návštěva; v přehledu tagů je jeho podíl.
- Pravidlo 2 mění chování: roboti hlášení v User-Agentu se místo zahození uloží s tagem
  `bot`. Bude vidět, kolik jich je. `DISABLE_BOT_CHECK` ztrácí smysl a nepoužívá se.
- Důvod se ukládá k návštěvě jako vlastnost `traffic_reason`. U návštěv mimo CZ a SK se
  navíc uloží číslo sítě `asn` (ne IP). Obojí je vidět v detailu návštěvy a jde podle toho
  filtrovat. Díky tomu půjde seznam sítí ladit podle dat, ne odhadem.
- User-Agent AI agenta se dá podvrhnout. Návštěva se proto jen označí; ověření proti
  zveřejněným rozsahům IP je až fáze 4, pokud se v datech objeví zneužití.
- Nastavení: `DISABLE_BOT_TAGGING`, `SHOW_BOT_TRAFFIC`, `BOT_ASN` zůstávají. Nové není
  potřeba; seznamy se mění v jednom souboru pull requestem.

### Viditelný filtr

V liště filtrů každého webu bude vždy čip **Roboti: skryti**. Jde přepnout na „zahrnuti“ a
„jen roboti“ (parametr `bots=all` / `bots=only` v adrese, stejně v API a MCP). Stav počítá
jedna funkce sdílená serverem i rozhraním, takže čip nemůže tvrdit něco jiného, než co dotaz
dělá. Platí pro všechny weby v instanci, protože je to součást lišty filtrů.

## 5. Upgrade Umami

Fork je na poslední vydané verzi **3.5.1** (2. 12. 2026). Upstream `master` má navíc 3
commity: bezpečnostní minima závislostí (`tar` 8, `cross-spawn`, `effect`, `terser`) a úpravu
`scripts/build-geo.js`, která koliduje s naší změnou (ASN databáze i na Vercelu). Větev `dev`
je o 600 commitů dál, ale nevydaná a s migracemi `28_*` a `29_*`; tu nebereme, počkáme na
vydání.

## 6. Fáze

| Fáze | Obsah | Ověření | Nasazení |
| --- | --- | --- | --- |
| 0 | tento dokument | – | PR, jen dokumentace |
| 1 | čip „Roboti: skryti“ a parametr `bots` | unit testy filtru, Playwright: čip je vidět, přepnutí mění čísla | PR → produkce |
| 2 | merge 3 commitů z upstreamu | celá sada testů, build s `VERCEL=1`, ASN databáze v balíčku funkce | PR → produkce |
| 3 | klasifikátor se třídami `bot` a `ai-agent`, signál `webdriver` z trackeru, důvod a `asn` k návštěvě | unit testy pravidel, Playwright e2e matice z kapitoly 3 | PR → produkce, kontrola první den |
| 4 | po 7 dnech: vyhodnotit důvody a sítě, doladit seznam, rozhodnout o ověřování AI agentů podle IP | dotazy přes API | samostatný PR |

## 7. Testy

GitHub Actions neplatíme, všechno běží lokálně před merge a výsledek je v popisu PR.

- **Unit (Vitest):** každé pravidlo zvlášť, pořadí pravidel, falešné zásahy (Čech na VPN,
  aplikace Facebooku, Seznam prohlížeč, iCloud Private Relay v Česku).
- **E2E (Playwright, `tests/e2e/bot-traffic.spec.ts`):** skutečný prohlížeč otevře stránku s
  trackerem proti lokálnímu Umami a test přes API ověří, co se uložilo.
  - „Člověk“: Chromium se spuštěním bez příznaku automatizace
    (`--disable-blink-features=AutomationControlled`), český jazyk, běžná obrazovka.
  - „Robot“: výchozí Playwright (`webdriver` zapnutý), headless User-Agent, farma
    1600×1600, IP cloudu.
  - „AI agent“: User-Agenty z kapitoly 2 a hlavička `Signature-Agent`.
  - Rozhraní: čip je vidět, výchozí čísla roboty neobsahují, přepnutí je přidá.
- **Po nasazení:** jedna návštěva s `webdriver` na produkční web her a kontrola, že má tag
  `bot` a ve výchozím pohledu není. Do čísel lidí se nepromítne.

Spuštění: `pnpm test` a `PLAYWRIGHT_BASE_URL=http://localhost:3100 pnpm test:e2e` (postup s
lokální databází doplní fáze 3 do `umami-instance-config.md`).
