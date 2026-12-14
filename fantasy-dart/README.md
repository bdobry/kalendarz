# Fantasy Dart

Prywatna, jednorazowa liga fantasy na MŚ PDC 2026/27. Strona: `nierobie.pl/fantasy-dart/`
(statyczny plik `public/fantasy-dart/index.html`), API: Cloudflare Worker + D1 (`src/worker.js`).

- `src/scoring.js` — cała logika (drabinka, punkty, zasady składu i transferów), testy w `scoring.test.js`.
- `src/data.json` — zawodnicy, kategorie, drabinka i terminy; generowane przez `build-data.mjs` z Wikipedii (miniaturki: `fetch-images.mjs`, wolne licencje z Wikipedii; brakujące uzupełnia `fetch-fs-images.mjs` zdjęciami z Flashscore).
- `schema.sql` — tabele D1.

```sh
npx wrangler d1 execute fantasy-dart --local --file=schema.sql   # lokalna baza
npx wrangler dev --port 8787                                     # API lokalnie (klucz admina w .dev.vars)
npx wrangler deploy                                              # wdrożenie
```

## Wpisywanie wyników (admin)

Nagłówek `x-admin-key: <klucz>` (sekret `ADMIN_KEY` Workera). Id meczu = `runda*100 + numer w drabince`
(101–164, 201–232, …, 701); lista meczów z zawodnikami jest w `GET /api/state`.

```sh
curl -X POST https://fantasy-dart.bdobry.workers.dev/api/admin/result \
  -H 'content-type: application/json' -H 'x-admin-key: …' \
  -d '{"id":101,"sets":{"luke-littler":3,"christian-kist":0},
       "stats":{"luke-littler":{"t180":6,"co100":2,"co170":1,"coPct":52.9,"avg":105.31,"nine":0},
                "christian-kist":{"t180":1,"co100":0,"co170":0,"coPct":20,"avg":88.4,"nine":0}}}'
```

`co100` to liczba checkoutów ≥100 (łącznie ze 170), `co170` — ile z nich to 170. Pominięte pole = nieznane
(bez punktów za tę statystykę, mecz oznaczony jako „statystyki niepełne”). Ponowne wysłanie nadpisuje wynik.

## Aplikacja i powiadomienia (Android/Chrome)

`public/fantasy-dart/manifest.webmanifest` + `sw.js` (instalacja na ekranie głównym, Web Push). Logika serwera:
`src/push.js` (VAPID + szyfrowanie aes128gcm na WebCrypto, bez zależności), testy w `push.test.js`.

```sh
node gen-vapid.mjs                                   # nowa para kluczy + gotowe komendy (raz, potem nie zmieniać)
npx wrangler secret put VAPID_PUBLIC                 # base64url, surowy klucz publiczny P-256 (65 B)
npx wrangler secret put VAPID_PRIVATE                # base64url, surowy klucz prywatny (32 B)
npx wrangler secret put VAPID_SUBJECT                # https://nierobie.pl/fantasy-dart/
npx wrangler d1 execute fantasy-dart --remote --file=schema.sql   # tabela push_subs
npx wrangler deploy                                  # razem z cronem co 15 min ([triggers] w wrangler.toml)
```

Kategorie (włączane per urządzenie w „Więcej”): `window` — otwarcie okna transferowego (przy wpisaniu ostatniego
wyniku rundy), `reminder` — ~3 h i ~1 h przed zamknięciem okna (tylko komu zostały transfery) i ~2 h przed blokadą
składów (brak składu / typu na mistrza), `mine` — wynik meczu z Twoim zawodnikiem, `daily` — podsumowanie dnia
ok. 01:30 czasu PL, `chat` — wiadomość na czacie ligi (domyślnie wyłączone, max 1 na 10 min). Lokalnie cron:
`npx wrangler dev --test-scheduled`, potem `curl localhost:8787/__scheduled`.
