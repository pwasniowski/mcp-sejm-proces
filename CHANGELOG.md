# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) +
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] - 2026-12-02

### Naprawione
- Pelny tekst odpowiedzi jest teraz takze w `structuredContent.text`. Claude Code pokazuje modelowi tylko `structuredContent`, gdy jest obecne - tekst z `content` (np. sklad zarzadu, tresc przepisu, uzasadnienie) do niego nie docieral (zgloszone 2026-12-02).

## [1.1.0] - 2026-12-01

Repozytorium: github.com/pwasniowski/mcp-sejm-proces (`repository` / `homepage` / `bugs` w
`package.json`), instalacja `npx -y github:pwasniowski/mcp-sejm-proces`.

### Added

- `search_prints`: sortowanie (`sort`: `newest` domyslnie, `oldest`, `number_desc`, `number_asc`), stronicowanie (`offset`, `structuredContent.pagination.next_offset`), filtr daty dokumentu (`date_from` / `date_to`). `title` jest opcjonalny - bez niego tool zwraca najnowsze druki.
- `search_prints`: dopasowanie po slowach (wszystkie musza wystapic, kolejnosc dowolna), bez rozrozniania wielkosci liter i polskich znakow ("podatku towarow" == "o podatku od towarów").
- `get_print`: pelne URL-e zalacznikow (`attachment_urls`), `web_url`, `delivery_date`, `process_print` w citation.
- `get_process`: druk bez wlasnego procesu (np. sprawozdanie `3249-A`, `400`) -> proces wskazany w `processPrint` druku (`requested_print`, `resolved_via_process_print`).
- Kod bledu `invalid_args` (zla data, nieznane `sort`, zly typ `limit`/`offset`/`title`).
- Testy: `test/search.mjs` (offline: wyszukiwanie, sortowanie, stronicowanie, URL-e, ponowienie 503, zapora, nie-tablica), smoke: najnowsze druki i przejscie po `processPrint`.

### Fixed

- `search_prints` zwracal NAJSTARSZE druki kadencji: lista z API przychodzi od druku nr 1, a tool bral pierwsze `limit` trafien. API ignoruje dla tej listy `limit`, `offset` i `title` (dziala tylko `sort`/`sort_by`, zmierzone 2026-12-01) - sortowanie i stronicowanie sa lokalne na liscie z cache.
- `search_prints` pisal "Znaleziono N" z liczba POKAZANYCH wynikow zamiast wszystkich trafien.
- URL procesu na sejm.gov.pl mial na sztywno `Sejm10.nsf` - dla procesu z kadencji 9 prowadzil do innego procesu o tym samym numerze. Teraz `Sejm{term}.nsf`; citation procesu ma `term`.
- `get_print`: pusta lista `processPrint` dawala pusty napis zamiast "brak".
- Warstwa HTTP: jedno ponowienie (nowym polaczeniem) po 502/503/504 i bledzie sieci; strona zapory "Request Rejected" i nie-JSON daja czytelny `upstream_error` zamiast bledu parsera; lista drukow w nieznanym ukladzie to blad, nie "brak wynikow".
- Komunikat `not_found` rozroznia brak druku od braku procesu.

### Security

- `npm audit fix` (zaleznosci przechodnie `@modelcontextprotocol/sdk`): 0 doradztw po aktualizacji lockfile'a.

### Unchanged

- Domyslna kadencja 10 (aktualna; potwierdzone `/sejm/term` -> `current: true`, od 2023-11-13).

## [1.0.0] - 2026-08-05

Pierwsze wydanie: `search_prints`, `get_print`, `get_process`.
