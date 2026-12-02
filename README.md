# mcp-sejm-proces

## Instalacja (zalecana, Windows / macOS / Linux)

Jednorazowo w terminalu (wymaga Node.js 20+):

```bash
npm install -g https://github.com/pwasniowski/mcp-sejm-proces/archive/refs/heads/main.tar.gz
```

Potem w `claude_desktop_config.json` (sciezke do folderu sprawdzisz komenda `npm root -g`):

```json
"sejm-proces": { "command": "node", "args": ["<npm root -g>/@legal-link/mcp-sejm-proces/dist/index.js"] }
```

Windows, domyslnie: `C:\\Users\\<uzytkownik>\\AppData\\Roaming\\npm\\node_modules\\@legal-link\\mcp-sejm-proces\\dist\\index.js`.
Aktualizacja: ta sama komenda `npm install -g ...`, potem restart Claude.

Gotowy `dist/` jest w repozytorium, wiec instalacja niczego nie kompiluje (kilka sekund).
Uruchamianie przez `npx -y github:...` (opisane nizej) tez dziala, ale przy pierwszym starcie
bywa wolniejsze niz limit startu Claude Desktop.


MCP server dla polskiego **procesu legislacyjnego** (druki sejmowe + historia procesu) przez
oficjalne, bezpłatne API Sejmu RP (`api.sejm.gov.pl`). Zero kluczy API.

Autor: Piotr Waśniowski, Legal Link.

Domyka trójkę z Twoim `mcp-isap` (ustawy, Dz.U./M.P.) i `mcp-eu-sparql`/`mcp-saos`/`mcp-nsa`
(orzecznictwo) — ten sam kontrakt `structuredContent.citations`, ten sam wzorzec kodów
błędów, ten sam `drift` test.

## Tools

- **`search_prints(title?, term?, sort?, date_from?, date_to?, limit?, offset?)`** — szuka
  druków danej kadencji, **domyślnie od najnowszego** (data dokumentu malejąco). `title` to
  słowa z tytułu: wszystkie muszą wystąpić, kolejność dowolna, wielkość liter i polskie znaki
  bez znaczenia (`"podatku towarow"` znajdzie „o podatku od towarów”). Bez `title` zwraca po
  prostu najnowsze druki (np. z `date_from`). `sort`: `newest` | `oldest` | `number_desc` |
  `number_asc`; stronicowanie przez `offset` (`structuredContent.pagination.next_offset`).
  API Sejmu dla listy druków ignoruje `limit`/`offset`/`title` (sprawdzone 2026-12-01) — tool
  ściąga pełną listę kadencji (~2 MB) i filtruje/sortuje lokalnie; wynik cache'owany 10 minut.
- **`get_print(nr, term?)`** — metadane druku: tytuł, daty, pełne URL-e załączników (PDF/DOCX), numer procesu.
- **`get_process(nr, term?)`** — **serce serwera**: pełna historia procesu legislacyjnego —
  etapy (czytania, prace komisji, głosowania), czy przyjęty, link do RCL, i **ELI wynikowego
  aktu** jeśli proces zakończył się publikacją. Dla druku dodatkowego / sprawozdania bez
  własnego procesu (np. `3249-A`) automatycznie pokazuje proces wskazany w `processPrint` druku.

Domyślna kadencja: **10** (aktualna od 13.11.2023) — sprawdź, czy to się nie zmieniło, jeśli
uruchamiasz ten serwer po kolejnych wyborach.

## Domykanie pętli z mcp-isap

`get_process` zwraca `ELI` (np. `"DU/2024/1635"`), gdy proces zakończył się publikacją aktu.
To ten sam identyfikator, który przyjmuje `mcp-isap.get_act` / `get_act_text` — droga
"druk → proces → aktualny tekst ustawy" jest teraz w pełni przejezdna między tymi dwoma
serwerami.

## Ważne pułapki (potwierdzone empirycznie, 2026-08-05)

- **Nie każdy druk ma własny proces.** HTTP 404 na `get_process` dla realnie istniejącego
  druku jest normalne (np. pisma dodatkowe, część raportów) — nie jest to błąd serwera.
  Sprawdzone na żywo: druk 200 i 400 (kadencja 10) nie mają procesu, druk 300 ma proces, ale
  `passed: false` i brak ELI.
- **`passed: false` nie znaczy "odrzucony przez Sejm".** Dla dokumentów typu "informacja
  rządowa" czy "lista kandydatów" to pole bywa `false`, bo takie dokumenty nie "przechodzą"
  w sensie ustawodawczym — to nie jest głosowanie, które przegrało.
- **Numer druku z sufiksem to inny dokument.** `"23-A"` (pismo dodatkowe do druku 23) ≠
  `"23"` — potwierdzone na żywym API (term9/prints/23-A zwraca inny tytuł).

## Build + run

```
npm install
npm run build
npm start                 # stdio transport

npm run drift              # offline - spójność INSTRUCTIONS/TOOLS/ErrorCode
npm run test:offline       # offline - walidacja, formatowanie, fixtures z żywych odpowiedzi
npm run test:search        # offline - wyszukiwanie/sortowanie/stronicowanie, ponowienie 503, zapora
npm run smoke               # LIVE - api.sejm.gov.pl (brak udokumentowanego dziennego limitu)
```

## Instalacja

### Uruchomienie prosto z GitHuba (bez paczki npm)

```bash
npx -y github:pwasniowski/mcp-sejm-proces
```

`npx` klonuje repozytorium, instaluje zależności i buduje `dist/` (skrypt `prepare`) przy
pierwszym uruchomieniu, potem startuje serwer stdio. Wymaga Node.js 18+ i `git`.

### Konfiguracja Claude Desktop

Dopisz do `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`,
Windows: `%APPDATA%\Claude\`) i zrestartuj Claude Desktop:

```json
{
  "mcpServers": {
    "sejm-proces": {
      "command": "npx",
      "args": ["-y", "github:pwasniowski/mcp-sejm-proces"]
    }
  }
}
```

Z lokalnego klonu (po `npm install && npm run build`):

```json
{
  "mcpServers": {
    "sejm-proces": {
      "command": "node",
      "args": ["<ścieżka>/mcp-sejm-proces/dist/index.js"]
    }
  }
}
```

## License

MIT — patrz [LICENSE](./LICENSE). Repozytorium: [github.com/pwasniowski/mcp-sejm-proces](https://github.com/pwasniowski/mcp-sejm-proces).
