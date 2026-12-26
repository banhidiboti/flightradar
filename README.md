# FlightWatch

Tisztán kliensoldali, teljes képernyős repülő-radar. Élőben mutatja a
Magyarország felett tartózkodó gépeket egy sötét Leaflet térképen (adsb.lol
élő ADS-B adataival), és böngésző-értesítést (`window.Notification`) küld,
amikor egy gép belép egy általad kijelölt figyelő zónába (kör a térképen) a
megadott magassági korlát alatt. Az appot
és a bezárt appnál is működő értesítéseket egy ingyenes Cloudflare Worker
szolgálja ki; push nélkül bármilyen statikus hostingról is fut.

## Miért kell mégis egy proxy, ha ez pure frontend?

Egyetlen ingyenes ADS-B API sem küld CORS fejlécet akárhonnan hívható
böngészős `fetch()`-hez (sem az OpenSky, sem az adsb.lol, sem a többi
tesztelt alternatíva) — mindegyik közvetlen böngészős hívása CORS hibával
elbukna, függetlenül attól, mennyire jó a frontend kód.

A megoldás egy pár soros, ingyenes **Vercel Edge Function**
([vercel-proxy/api/proxy.js](vercel-proxy/api/proxy.js)), ami:
- továbbítja a kérést az adsb.lol felé (ha az nem válaszol, az adsb.fi felé),
- hozzáadja a hiányzó CORS fejlécet,
- röviden (8 mp) gyorsítótárazza a választ a Vercel edge-en, hogy ha többen
  egyszerre használják, ne szorozódjon az upstream kérések száma a látogatók
  számával.

A GitHub Pages rész így is 100%-ban statikus marad (HTML/CSS/JS, build nélkül),
csak az adatlekérés egy vékony proxyn megy át.

A `worker/` mappában ugyanez megvan Cloudflare Workerként is, de az adsb.lol és
az adsb.fi a tesztek során tartósan elutasította (429 / 403) a Cloudflare
Workerek hálózatából érkező kéréseket — ezért költözött a proxy Vercelre.

### Miért adsb.lol, nem OpenSky Network?

Eredetileg OpenSky-t használta a proxy, de kiderült, hogy az OpenSky
szervere ~20 másodpercig lógva hagyja, majd némán eldobja a Cloudflare
Workerek hálózatából érkező valódi adatlekérést — miközben egy sima
szerverről/gépről azonnal, hibátlanul válaszol ugyanarra a lekérdezésre.
(Nagy valószínűséggel szándékosan szűri a nagy felhő-/CDN-szolgáltatók IP-
tartományait.) Emiatt a proxy adsb.lol-t hívja helyette: ez kifejezetten
ilyen beágyazott/proxyzott használatra szánt, ingyenes, regisztráció és API
kulcs nélküli szolgáltatás, és bónuszként a géptípust is közvetlenül adja
(nem kell hozzá külön lekérdezés).

Egy dolog, amire figyelni kell: adsb.lol **elutasítja a túl általános/hiányzó
User-Agent fejlécű kéréseket** ("too generic; include valid contact info").
A proxy ezért explicit beállít egyet (`FlightWatch/1.0 (+https://...)`) — ha
forkolod a projektet, érdemes ezt lecserélni a saját repód/kontaktod URL-jére.

## Miért OpenStreetMap csempe "sötét" szűrővel, nem CartoDB Dark Matter?

A klasszikus ingyenes CartoDB Dark Matter raster végpont (`basemaps.cartocdn.com`)
mára API kulcsot igényel — kulcs nélkül egy "API KEY REQUIRED" vízjeles
placeholder csempét ad vissza (HTTP 200-cal, tehát csendben, hibaüzenet
nélkül bukik el). Hogy az app kulcs/regisztráció nélkül is azonnal működjön
GitHub Pages-en, helyette szabvány OpenStreetMap csempéket tölt be, és egy
CSS `filter: invert(...)` trükkel (`css/style.css`, `.leaflet-tile-pane`)
alakítja sötét témára. Ha mégis valódi CARTO Dark Matter csempét akarsz:
kérj ingyenes API kulcsot a [carto.com](https://carto.com/)-on, és cseréld
ki a `DARK_TILE_URL`-t a [js/mapView.js](js/mapView.js) elején (a komment ott
tartalmazza a pontos URL-mintát), majd vedd ki a CSS filtert.

## Projektstruktúra

```
index.html              # teljes képernyős térkép + overlay panelek
css/style.css           # stílus (sötét térkép-filter, overlay panelek, gép-ikonok)
js/
  main.js                # összekötés: állapot, poll ciklus, zóna, kiválasztott gép
  ui.js                  # DOM renderelés (panelek, listák, beállítások)
  mapView.js             # Leaflet térkép: gépek, folyamatos mozgás, nyomvonal, zóna, útvonal
  config.js              # localStorage-ban tárolt beállítások, Magyarország bbox, validáció
  adsbClient.js          # proxy hívása, timeout/hibakezelés, ADS-B válasz parse
  zoneTracker.js         # zóna-állapot, csak belépéskor riaszt
  alertLog.js            # riasztási napló (utolsó 50, localStorage)
  notifications.js       # értesítések engedélye, ki/be kapcsolása, megjelenítése
  wakeLock.js            # képernyő ébren tartása
  flightLookup.js        # útvonal/légitársaság (adsbdb.com) és fotó (planespotters.net), csak igény szerint
  airlines.js            # gyakori légitársaságok neve hívójel alapján (WZZ → Wizz Air)
  aircraftTypes.js       # géptípus-kódok olvasható neve (A20N → Airbus A320neo)
  airports.js            # Liszt Ferenc repülőtér adatai, "narancssárga" küszöbértékek
  geo.js                 # távolság, pozíció-előrejelzés, égtáj
  push.js                # feliratkozás a szerveren a bezárt appos értesítésekre
sw.js                   # service worker: értesítések megjelenítése, push fogadása
server/
  index.js               # Cloudflare Worker: feliratkozás API + percenkénti időzítő
  watch.js               # melyik gép lépett be kinek a zónájába
  webpush.js             # Web Push küldés (titkosítás, VAPID)
  schema.sql             # az adatbázis (D1) táblája
wrangler.jsonc          # a Worker beállításai
.assetsignore           # mely fájlok nyilvánosak a Workeren
manifest.json, icons/   # telepíthető alkalmazás ikon/név
vercel-proxy/
  api/proxy.js           # a használt CORS proxy (Vercel Edge Function): adsb.lol, tartalék: adsb.fi
worker/
  worker.js              # ugyanez Cloudflare Workerként (alternatíva, lásd fent)
  wrangler.toml          # Wrangler CLI konfig
```

## 1. lépés — Saját proxy telepítése (opcionális)

Az app alapból a [js/config.js](js/config.js) `DEFAULT_PROXY_URL` címén lévő,
már telepített proxyt használja, ehhez semmit nem kell beállítani. Ha sajátot
szeretnél:

```bash
cd vercel-proxy
npx vercel          # első alkalommal: bejelentkezés + projekt létrehozása
npx vercel --prod   # éles telepítés
```

A proxy címe: `https://<a projekt éles domainje>/api/proxy`. Ezt írd be a
vezérlőpanelen, vagy a `DEFAULT_PROXY_URL`-be.

**Fontos:** az állandó, éles domaint használd (Vercel dashboard → a projekt →
*Domains*), ne a telepítéskor kiírt, `projekt-<véletlen azonosító>-csapat.vercel.app`
alakú címet. Az utóbbi egyetlen telepítéshez tartozik, és ha az a telepítés
törlődik, az app `DEPLOYMENT_NOT_FOUND` (404) hibával leáll.

### Opcionális: saját domainre szűkített CORS

Ha a proxyt csak a saját GitHub Pages oldalad használja, a Vercel dashboardon
(*Settings → Environment Variables*) beállíthatod:
`ALLOWED_ORIGIN` = `https://felhasznalonev.github.io` (alapértelmezetten `*`,
azaz bárhonnan hívható).

Nincs szükség API kulcsra vagy fiókra sem adsb.lol, sem az útvonal-
lekérdezéshez használt adsbdb.com oldalán — mindkettő szabadon, regisztráció
nélkül hívható.

## 2. lépés — Az app használata

**Helyi teszteléshez:** nyisd meg az `index.html`-t egy statikus szerveren
(ES modulokat a böngésző nem tölt be `file://`-ról, kell egy egyszerű local
szerver):
```bash
npx serve .
# vagy: python -m http.server 8080
```

**A felületen:**

- **Térkép** — a gépek a két frissítés között is folyamatosan mozognak (az utolsó irány és sebesség alapján becsülve, legfeljebb 40 mp-ig). Színek:
  - **sárga** — áthaladó forgalom,
  - **narancssárga** — a Liszt Ferenc repülőtér 50 km-es körzetében, 3500 m alatt, tehát valószínűleg onnan indul vagy oda érkezik,
  - **piros, pulzáló** — a figyelő zónádban van, a megadott magasság alatt.
- **Koppints egy gépre** a részletekért: légitársaság, típus, fotó (ha van), honnan → hová, becsült hátralévő idő, magasság, sebesség. A *Követés* a géppel együtt mozgatja a térképet. A sárga vonal a megfigyelt nyomvonal, a kék/zöld vonal az útvonal egyenes közelítése.
- **Gépek** — kereshető lista járat, légitársaság, típus vagy lajstromjel szerint, a zónához közeliek elöl. Szűrhető a zónádra és Budapestre; ez utóbbi a repülőtér ikonjára koppintva is megnyílik.
- **Riasztások** — az utolsó 50 gép, amely belépett a zónádba, akkor is, ha az értesítésről lemaradtál.
- **Beállítások** — minden azonnal érvényes és mentődik:
  - *Sugár* és *magasság* csúszkával,
  - *Áthelyezés a térképen* — a következő koppintás helyére teszi a zónát (máskor a koppintás nem mozdítja el), *Zóna a helyemre* — a telefon helyére,
  - *Értesítés* ki/be és próbaértesítés,
  - *Képernyő ébren tartása* — zárolt képernyőnél a telefon leállítja a figyelést, ezzel nyitott appnál elkerülhető,
  - *Haladó*: frissítési idő, saját proxy, a figyelés szüneteltetése.
- A jobb alsó gombok a saját helyedre, illetve a zónádhoz visznek.

Az útvonal az [adsbdb.com](https://api.adsbdb.com), a fotó a [planespotters.net](https://www.planespotters.net) ingyenes adatbázisából jön, csak a kiválasztott vagy a zónába belépő géphez. Sok géphez (magán-, katonai) nincs találat.

**iPhone-on** az értesítéshez telepíteni kell: Safari → *Megosztás* → *Főképernyőhöz adás*, majd az ikonról megnyitva kapcsold be.

## Értesítés bezárt appnál

Az értesítés bekapcsolásakor a telefon push-címe és a zóna a Worker
adatbázisába (Cloudflare D1) kerül; kikapcsoláskor törlődik. A Worker percenként
lekéri a gépeket, és push értesítést küld a zónába belépőkről. Két ellenőrzés
között a gépek útját is végigszámolja, így a gyorsan átrepülőkről sem marad le.
Háromnál több új gépről egyszerre egyetlen összesítő értesítés jön.

Telepítés: a Cloudflare a `main` ágra érkező minden push után magától telepít.
Új fiókban egyszer kell beállítani:

```bash
npx wrangler login
npx wrangler d1 create flightwatch            # a kapott id a wrangler.jsonc-be
npx wrangler d1 execute flightwatch --remote --file server/schema.sql
npx wrangler secret put VAPID_PRIVATE_KEY     # a wrangler.jsonc publikus kulcsának párja
```

Helyi futtatás: a titkos kulcs a `.dev.vars` fájlban van (nincs a repóban),
majd `npx wrangler dev --test-scheduled`. A percenkénti ellenőrzést a
`http://localhost:8787/__scheduled` megnyitása indítja el. Windowson, ha a
PowerShell letiltja az `npx`-et, használd az `npx.cmd`-t.

## 3. lépés — Telepítés GitHub Pages-re

1. Hozz létre egy GitHub repót, és töltsd fel ezt a mappát (a `worker/`
   és a `vercel-proxy/` mappa is mehet bele, azokat a GitHub Pages nem futtatja).
2. Repo *Settings → Pages → Build and deployment → Source: Deploy from a
   branch*, válaszd a `main` branch-et és a gyökér (`/`) mappát.
3. Néhány percen belül elérhető lesz: `https://felhasznalonev.github.io/repo-nev/`.
4. Nyisd meg, állítsd be a zónát és engedélyezd az értesítéseket — a figyelés
   magától elindul.

## Korlátok, amikről tudni kell

- **Az értesítés legfeljebb kb. 1 percet késik** bezárt appnál, mert a Worker
  percenként ellenőriz. Ha a szerver nem érhető el, az app nyitva tartva
  továbbra is szól.
- **Megosztott rate limit** — alapértelmezésben mindenki ugyanazt a proxyt
  használja, tehát ugyanazt az adsb.lol/adsb.fi kvótát osztja. A proxy 8 mp-es edge-cache-e ez ellen sokat
  segít (egyszerre érkező kérések egy közös upstream hívást osztanak meg),
  de nagyon sok egyidejű látogatónál elvileg még mindig előfordulhat átmeneti
  429-es hiba — ez magától helyreáll, a következő pollozási ciklusban.
- **Magasság hiányozhat** — ha egy adott gépnél sem `alt_geom`, sem
  `alt_baro` nem szám (pl. adatkiesés), vagy a gép a földön van, a gépet
  kihagyjuk a térképi megjelenítésből is (nem tudjuk megállapítani a
  magasságát).
- **HTTPS szükséges** — a `Notification.requestPermission()` csak HTTPS
  (vagy `localhost`) felől működik; GitHub Pages ezt alapból biztosítja.
- **Sötét térkép = CSS filter, nem valódi sötét csempekészlet** — lásd
  fentebb; ingyenes és kulcs nélküli, de egy valódi dark-mode tile szettnél
  (pl. fizetős/regisztrált CARTO) kontrasztosabb/részletesebb eredményt kapnál.
