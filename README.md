# Shitmas weboldal + Red Candle Run egy csomagban

Az oldal alján ott a játék: Shitmas a weboldalon végigzuhan a piros gyertyán, és a játék kezdőpozíciójába érkezik.

## Mi van a csomagban

| Fájl | Mire való |
|---|---|
| `public/index.html`, `public/config.js`, `public/shitmas.png` | a weboldal |
| `public/game/` | a játék (ugyanaz, mint eddig, plusz a beágyazott mód) a zenékkel |
| `functions/api/` | ranglista, napi chart, holder szintek (ugyanazok, mint a játék csomagjában) |
| `server/lib.js`, `schema.sql` | a függvények közös része és az adatbázis szerkezete |
| `wrangler.toml` | a projekt neve és a D1 adatbázis (a `database_id` már benne van) |

## Feltöltés

A csomag mappájában:

```
npx wrangler pages deploy
```

A projekt neve `shitmas`. Ha még nincs ilyen projekted, a wrangler felajánlja, hogy létrehozza.

Az adatbázis ugyanaz, mint a játéké (`red-candle-run-scores`), ezért a ranglista közös a `red-candle-run.pages.dev` oldallal. A táblák már megvannak, a `schema.sql`-t nem kell újra futtatni.

### Két kulcs, egyszer

A kulcsok projektenként külön vannak, ezért a `shitmas` projektnek is meg kell adni őket (a régi projektből nem öröklődnek):

```
npx wrangler pages secret put HELIUS_API_KEY --project-name shitmas
npx wrangler pages secret put COINGECKO_API_KEY --project-name shitmas
npx wrangler pages deploy
```

Nélkülük is működik az oldal és a játék, csak a tárca-összekötés rejtve marad, és a napi pálya gyakorló chartból készül.

### Ha inkább a meglévő játék-projektre tennéd

A `wrangler.toml` első sorát írd át erre: `name = "red-candle-run"`. Akkor nem kell kulcsokat megadni, viszont a `red-candle-run.pages.dev` cím ezentúl a weboldalt nyitja meg, a játék pedig az alján és a `/game/` címen lesz.

## Hogyan kapcsolódik a kettő

- A játék egy keretben (iframe) ül az oldal legalján: `game/index.html#embed`. Külön oldalon is megnyílik: `/game/`.
- Beágyazva a játék nem rajzolja ki a futót, amíg a weboldal Shitmasa meg nem érkezik. Közben folyamatosan megüzeni az oldalnak, hol áll a futó a képernyőn.
- Az utolsó képernyőnyi görgetésen a zuhanó Shitmas kilép a gyertyából, a futó helyére sodródik és a méretére zsugorodik. Amikor odaér, a játék átveszi: innentől a játék saját figurája áll ott, és megjelenik a PLAY.
- Ha visszagörgetsz, a játék elrejti a futót, és újra a weboldal Shitmasa látszik.
- Futam közben a görgetés zárolva van (telefonon a legyintés a csapódás, gépen az egérgörgő nem viszi el az oldalt). Szünetnél, a kezdőképernyőn és a futam végén az oldal a játék fölött is görgethető; bal felül ott a „BACK UP” gomb.
- A játék indulásakor a weboldal csengőszava elhallgat, hogy ne szóljon egyszerre a zenével.
- Ha a játék nem tölt be, az oldal alján a játék címe és egy „Play the game” gomb jelenik meg helyette.

## Linkek

`public/config.js`:

- `stickers`: a Telegram matricacsomag linkje. Amíg üres, a gomb nem látszik.
- `telegram`, `x`: ha kitöltöd, megjelennek a kisbetűs résznél.
- `buy`, `ca`, `explorer`: vásárlás, szerződéscím, Solscan.
- `game`, `embed`: a játék címe külön oldalként és beágyazva. Ha a játékot másik címről akarod betölteni, itt írd át (pl. `https://red-candle-run.pages.dev/#embed`).

A játék saját beállításai a `public/game/config.js` fájlban vannak, változatlanul.

## Kinézet

Az oldal a játék színeit és betűit használja (Lilita One, Rubik, ugyanaz az éjszakai ég, hold, halvány gyertyák, égősor, piros árfolyamvonal). A kert az „all-time high”-on áll, alatta a piros gyertya visz lefelé, a kártyákon a „MARKET −12%” címkék a játék kijelzőjét idézik. Az édességek a „support” szintet adják, amin Shitmas átszakad.

## Vercel

Ugyanez a mappa Vercelre is feltehető: a Vercel a `public` mappát szolgálja ki, build nélkül.
A `functions` mappa ott nem fut, ezért a játék Vercelen a `red-candle-run.pages.dev` ranglistáját
használja (`public/game/config.js`), így a ranglista közös marad.

## Egyetlen, örök ranglista

A játék már csak egy ranglistát mutat (minden idők legjobbjai), és minden futam oda számít, a napi chartos is.
A régi napi és heti táblákon maradt eredményeket egyszer át kell emelni:

```
npx wrangler d1 execute red-candle-run-scores --remote --file=migrate-lifetime.sql
```

(Az adatbázis nevét a `wrangler.toml` `database_name` sora adja; többször is lefuttatható, pontszámot nem csökkent.)
