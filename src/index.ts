#!/usr/bin/env node
// MCP server - polski proces legislacyjny (druki sejmowe + etapy procesu)
// przez oficjalne, bezplatne API Sejmu RP (api.sejm.gov.pl).
//
// Endpoint: https://api.sejm.gov.pl/sejm
// Dokumentacja: https://api.sejm.gov.pl/
//
// Tooly:
//   - search_prints  - druki po slowach z tytulu / dacie, najnowsze najpierw (filtrowanie lokalne)
//   - get_print      - szczegoly konkretnego druku
//   - get_process    - historia procesu legislacyjnego (etapy, RCL, ELI wyniku)
//
// structuredContent.citations - dwa warianty w zaleznosci od tool:
//   druki:   { title, url, print_number, term, document_date }
//   procesy: { title, url, print_number, passed, eli, display_address, rcl_link }
//
// Razem z mcp-isap (Dz.U./M.P.) domyka luke: druk -> proces -> ELI aktu ->
// pelny tekst przez mcp-isap.get_act_text.

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { isValidTerm, isValidPrintNumber, normalizePrintNumber, isValidIsoDate, CURRENT_TERM } from "./validate.js";
import { searchPrints, PRINT_SORTS, type PrintSort } from "./search.js";
import { fetchPrintsList, fetchPrint, fetchProcess, NotFoundError, UpstreamError } from "./api.js";
import {
    buildPrintCitation,
    buildProcessCitation,
    formatPrint,
    formatPrintsSearchResults,
    formatProcess,
} from "./format.js";

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const READ_ONLY_ANNOTATIONS = {
    readOnlyHint: true,
    idempotentHint: true,
    destructiveHint: false,
    openWorldHint: true, // upstream api.sejm.gov.pl
} as const;

const TOOLS = [
    {
        name: "search_prints",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Szuka druków sejmowych danej kadencji - domyślnie NAJNOWSZE najpierw (data dokumentu " +
            "malejąco). `title` = słowa z tytułu: każde musi wystąpić, kolejność dowolna, wielkość " +
            "liter i polskie znaki bez znaczenia ('podatku towarow' znajdzie 'o podatku od towarów'). " +
            "Bez `title` zwraca po prostu najnowsze druki (np. z `date_from`). Stronicowanie: `offset`. " +
            "API Sejmu nie filtruje ani nie stronicuje listy po swojej stronie - tool ściąga pełną " +
            "listę druków kadencji (ok. 2 MB, kilka tysięcy pozycji) i filtruje lokalnie, więc " +
            "pierwsze wywołanie w sesji jest wolniejsze niż kolejne (cache 10 min). " +
            "Bledy: `invalid_term`, `invalid_args`, `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                title: {
                    type: "string",
                    description:
                        "Słowa z tytułu druku (wszystkie muszą wystąpić; fragment słowa wystarczy). Opcjonalne.",
                },
                term: {
                    type: "number",
                    description: `Kadencja Sejmu. Domyślnie ${CURRENT_TERM} (aktualna, od 13.11.2023).`,
                },
                sort: {
                    type: "string",
                    description:
                        "Kolejność: 'newest' (domyślnie - data dokumentu malejąco), 'oldest', " +
                        "'number_desc', 'number_asc' (numer druku).",
                    enum: [...PRINT_SORTS],
                },
                date_from: {
                    type: "string",
                    description: "Tylko druki z datą dokumentu OD (YYYY-MM-DD, włącznie).",
                },
                date_to: {
                    type: "string",
                    description: "Tylko druki z datą dokumentu DO (YYYY-MM-DD, włącznie).",
                },
                limit: {
                    type: "number",
                    description: "Maks liczba wyników (1-50). Domyślnie 10.",
                    minimum: 1,
                    maximum: 50,
                },
                offset: {
                    type: "number",
                    description: "Ile wyników pominąć (stronicowanie, od 0). Domyślnie 0.",
                    minimum: 0,
                },
            },
            required: [],
        },
    },
    {
        name: "get_print",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Szczegóły druku sejmowego po numerze: tytuł, daty, załączniki (PDF), i numer " +
            "powiązanego procesu legislacyjnego (jeśli druk taki proces zainicjował - nie " +
            "każdy druk ma własny proces, np. pisma dodatkowe do innego druku). " +
            "Bledy: `missing_arg`, `invalid_term`, `invalid_print_number`, `not_found`, `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                nr: {
                    type: "string",
                    description: "Numer druku, np. '383', '23-A'.",
                },
                term: {
                    type: "number",
                    description: `Kadencja Sejmu. Domyślnie ${CURRENT_TERM}.`,
                },
            },
            required: ["nr"],
        },
    },
    {
        name: "get_process",
        annotations: READ_ONLY_ANNOTATIONS,
        description:
            "Pełna historia procesu legislacyjnego dla danego druku: etapy (czytania, prace " +
            "komisji, głosowania), czy został przyjęty, link do RCL, i ELI wynikowego aktu " +
            "jeśli proces zakończył się publikacją (Dz.U. lub M.P.). NIE każdy druk ma proces " +
            "- dokumenty typu 'informacja rządowa' czy 'lista kandydatów' zwykle nie mają ELI " +
            "i `passed` bywa `false` bez żadnej wady - to nie znaczy 'odrzucony', tylko 'nie " +
            "podlega przyjęciu w sensie ustawodawczym'. Dla aktualnego statusu obowiązywania " +
            "wynikowego aktu użyj `mcp-isap.get_act` z ELI z tej odpowiedzi. " +
            "Bledy: `missing_arg`, `invalid_term`, `invalid_print_number`, `not_found`, `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                nr: {
                    type: "string",
                    description: "Numer druku, dla którego szukamy procesu (zwykle = numerowi druku bazowego).",
                },
                term: {
                    type: "number",
                    description: `Kadencja Sejmu. Domyślnie ${CURRENT_TERM}.`,
                },
            },
            required: ["nr"],
        },
    },
] as const;

const INSTRUCTIONS = `Ten serwer MCP udostepnia polski proces legislacyjny (druki sejmowe + historia procesu) przez oficjalne, bezplatne API Sejmu RP (api.sejm.gov.pl). Zero kluczy API, zero udokumentowanego dziennego limitu (w przeciwienstwie do mcp-wl-vat).

## Kolejnosc wywolan

1. \`search_prints\` - masz tylko temat/slowa z tytulu albo szukasz NAJNOWSZYCH drukow; wyniki domyslnie od najnowszego (data dokumentu), slowa w dowolnej kolejnosci, bez wymogu polskich znakow. Dalsze strony: \`offset\` (pole \`next_offset\`). Zawezanie: \`date_from\` / \`date_to\`. Bez \`title\` dostajesz po prostu najnowsze druki kadencji.
2. \`get_print\` - masz juz numer druku, chcesz metadane (tytul, daty, PDF).
3. \`get_process\` - masz numer druku, chcesz wiedziec co sie z nim stalo: etapy, glosowania, czy przeszedl, jaki akt z tego wyszedl (ELI).

## Domykanie petli z mcp-isap

\`get_process\` zwraca pole \`ELI\` gdy proces zakonczyl sie publikacja aktu (np. "DU/2024/1635"). To jest DOKLADNIE ten identyfikator, ktory przyjmuje \`mcp-isap.get_act\` / \`mcp-isap.get_act_text\` - jesli user pyta o aktualny tekst albo status obowiazywania wynikowej ustawy, przekaz to ELI do mcp-isap, NIE zgaduj z pamieci.

## Twarde ograniczenia

- Nie kazdy druk ma wlasny proces - dla druku dodatkowego / sprawozdania (np. "3249-A") \`get_process\` sam przechodzi do procesu wskazanego w polu processPrint druku i mowi o tym w odpowiedzi. 404 (\`not_found\`) zostaje tylko, gdy druk nie nalezy do zadnego procesu (np. niektore raporty, informacje) - to nie jest blad tego serwera.
- \`passed: false\` NIE zawsze znaczy "odrzucony przez Sejm" - dla dokumentow typu "informacja rzadowa" czy "lista kandydatow" to pole moze byc false, bo takie dokumenty nie "przechodza" w sensie ustawodawczym. Sprawdz \`documentType\` zanim zinterpretujesz \`passed\`.
- \`search_prints\` sciaga PELNA liste drukow danej kadencji (kilka tysiecy pozycji, ~2MB) i filtruje, sortuje i stronicuje LOKALNIE (API Sejmu ignoruje dla tej listy limit/offset/title) - pierwsze wywolanie w sesji jest wolniejsze. Wynik cache'owany 10 minut per kadencja.
- Numer druku moze miec sufiks (np. "23-A" dla pisma dodatkowego do druku 23) - to NIE jest ten sam dokument co "23".
- Kadencja domyslna to ${CURRENT_TERM} (aktualna od 13.11.2023) - zmieni sie po kolejnych wyborach, sprawdz czy to nadal aktualne zamiast przyjmowac to na wiare z pamieci.

## Iteracja po bledach

Tool zwraca \`isError: true\` + tekst z prefixem \`[code]\`. Kody:
- \`missing_arg\` - brakujacy wymagany parametr.
- \`invalid_args\` - parametr ma zly typ albo format (np. date_from inne niz YYYY-MM-DD, nieznane \`sort\`). Popraw i powtorz.
- \`invalid_term\` - kadencja nie jest dodatnia liczba calkowita w sensownym zakresie.
- \`invalid_print_number\` - zly format numeru druku (oczekiwane: cyfry, opcjonalnie '-' + 1-4 znaki).
- \`not_found\` - HTTP 404 z API Sejmu. Dla \`get_process\` to MOZE oznaczac po prostu "ten druk nie ma procesu", nie awarie.
- \`upstream_error\` - inny blad komunikacji (timeout, 5xx, zapora "Request Rejected", nie-JSON). Konektor juz raz ponowil 502/503/504. Retry raz przed surface do uzytkownika.

## Styl odpowiedzi

- Cytuj z numerem druku i kadencja: "druk nr 383 (kadencja 9)".
- Dla ELI wynikowego aktu, zawsze podaj rowniez display_address (np. "Dz.U. 2024 poz. 1635"), nie tylko goly identyfikator.
- NIE wymyslaj etapow procesu ani tresci drukow - wszystko z \`structuredContent.citations\`.`;

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

type ErrorCode =
    | "missing_arg"
    | "invalid_args"
    | "invalid_term"
    | "invalid_print_number"
    | "not_found"
    | "upstream_error";

function errorResult(text: string, code: ErrorCode) {
    return {
        content: [{ type: "text" as const, text: `[${code}] ${text}` }],
        structuredContent: { error_code: code },
        isError: true,
    };
}

function resolveTerm(args: Record<string, unknown>): { term: number } | { error: ReturnType<typeof errorResult> } {
    if (args.term === undefined) return { term: CURRENT_TERM };
    if (typeof args.term !== "number" || !isValidTerm(args.term)) {
        return { error: errorResult(`'${args.term}' nie jest poprawnym numerem kadencji (1-30).`, "invalid_term") };
    }
    return { term: args.term };
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleSearchPrints(args: Record<string, unknown>) {
    if (args.title !== undefined && args.title !== null && typeof args.title !== "string") {
        return errorResult("parametr 'title' ma byc tekstem.", "invalid_args");
    }
    const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : undefined;
    const termResult = resolveTerm(args);
    if ("error" in termResult) return termResult.error;
    const { term } = termResult;
    for (const k of ["limit", "offset"] as const) {
        if (args[k] !== undefined && args[k] !== null && (typeof args[k] !== "number" || !Number.isFinite(args[k]))) {
            return errorResult(`parametr '${k}' ma byc liczba.`, "invalid_args");
        }
    }
    const limit = typeof args.limit === "number" ? Math.min(50, Math.max(1, Math.floor(args.limit))) : 10;
    const offset = typeof args.offset === "number" ? Math.max(0, Math.floor(args.offset)) : 0;
    let sort: PrintSort = "newest";
    if (args.sort !== undefined && args.sort !== null) {
        if (typeof args.sort !== "string" || !(PRINT_SORTS as readonly string[]).includes(args.sort)) {
            return errorResult(`parametr 'sort' musi byc jednym z: ${PRINT_SORTS.join(", ")}.`, "invalid_args");
        }
        sort = args.sort as PrintSort;
    }
    const dates: { date_from?: string; date_to?: string } = {};
    for (const k of ["date_from", "date_to"] as const) {
        const v = args[k];
        if (v === undefined || v === null) continue;
        if (typeof v !== "string" || !isValidIsoDate(v.trim())) {
            return errorResult(`parametr '${k}' ma format YYYY-MM-DD, dostano "${String(v)}".`, "invalid_args");
        }
        dates[k] = v.trim();
    }

    const all = await fetchPrintsList(term);
    const r = searchPrints(all, {
        title,
        dateFrom: dates.date_from,
        dateTo: dates.date_to,
        sort,
        offset,
        limit,
    });
    const sortLabel: Record<PrintSort, string> = {
        newest: "od najnowszego (data dokumentu)",
        oldest: "od najstarszego (data dokumentu)",
        number_desc: "numer druku malejąco",
        number_asc: "numer druku rosnąco",
    };
    const filters = [
        dates.date_from && `od ${dates.date_from}`,
        dates.date_to && `do ${dates.date_to}`,
    ]
        .filter(Boolean)
        .join(", ");

    return {
        content: [
            {
                type: "text" as const,
                text: formatPrintsSearchResults(r.items, title, r.totalSearched, {
                    totalMatches: r.totalMatches,
                    offset: r.offset,
                    nextOffset: r.nextOffset,
                    sortLabel: sortLabel[sort],
                    filters: filters ? `data dokumentu ${filters}` : undefined,
                }),
            },
        ],
        structuredContent: {
            citations: r.items.map(buildPrintCitation),
            total_matches: r.totalMatches,
            total_searched: r.totalSearched,
            term,
            sort,
            pagination: {
                offset: r.offset,
                limit,
                returned: r.items.length,
                has_more: r.nextOffset !== null,
                next_offset: r.nextOffset,
            },
        },
    };
}

async function handleGetPrint(args: Record<string, unknown>) {
    if (typeof args.nr !== "string") {
        return errorResult("parametr 'nr' jest wymagany (numer druku, np. '383').", "missing_arg");
    }
    const nr = normalizePrintNumber(args.nr);
    if (!isValidPrintNumber(nr)) {
        return errorResult(`'${args.nr}' nie jest poprawnym numerem druku.`, "invalid_print_number");
    }
    const termResult = resolveTerm(args);
    if ("error" in termResult) return termResult.error;
    const { term } = termResult;

    const print = await fetchPrint(term, nr);
    return {
        content: [{ type: "text" as const, text: formatPrint(print) }],
        structuredContent: { citations: [buildPrintCitation(print)] },
    };
}

async function handleGetProcess(args: Record<string, unknown>) {
    if (typeof args.nr !== "string") {
        return errorResult("parametr 'nr' jest wymagany (numer druku).", "missing_arg");
    }
    const nr = normalizePrintNumber(args.nr);
    if (!isValidPrintNumber(nr)) {
        return errorResult(`'${args.nr}' nie jest poprawnym numerem druku.`, "invalid_print_number");
    }
    const termResult = resolveTerm(args);
    if ("error" in termResult) return termResult.error;
    const { term } = termResult;

    // Druki dodatkowe / sprawozdania nie maja wlasnego procesu (404), ale API druku wskazuje
    // proces, do ktorego naleza (`processPrint`, np. 3249-A -> 3135). Zamiast odsylac model
    // do get_print, idziemy tam sami - jedno dodatkowe zapytanie tylko w tej galezi.
    let process;
    let resolvedFrom: string | null = null;
    try {
        process = await fetchProcess(term, nr);
    } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        let target: string | undefined;
        try {
            const print = await fetchPrint(term, nr);
            target = print.processPrint?.find((x) => x && x !== nr);
        } catch (e2) {
            if (!(e2 instanceof NotFoundError)) throw e2;
        }
        if (!target) throw e;
        process = await fetchProcess(term, target);
        resolvedFrom = nr;
    }
    const note = resolvedFrom
        ? `Druk ${resolvedFrom} nie ma wlasnego procesu - pokazano proces druku ${process.number}, do ktorego nalezy (pole processPrint).\n\n`
        : "";
    return {
        content: [{ type: "text" as const, text: note + formatProcess(process, term) }],
        structuredContent: {
            citations: [buildProcessCitation(process, term)],
            ...(resolvedFrom && { requested_print: resolvedFrom, resolved_via_process_print: process.number }),
        },
    };
}

// ---------------------------------------------------------------------------
// Server wiring
// ---------------------------------------------------------------------------

const server = new Server(
    { name: "mcp-sejm-proces", version: "1.1.1" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
    })),
}));

// Claude Code (i niektore inne klienty MCP) pokazuja modelowi TYLKO structuredContent, gdy jest
// obecne - pelny tekst odpowiedzi (content[].text) wtedy ginie (zgloszone 2026-12-02: sklad zarzadu,
// tresc przepisu). Dlatego kazdy wynik z structuredContent dostaje w nim tez pole "text" z pelna trescia.
export function zPelnymTekstem<T>(wynik: T): T {
    const r = wynik as unknown as { content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown };
    const sc = r?.structuredContent;
    if (!sc || typeof sc !== "object" || Array.isArray(sc) || !Array.isArray(r.content)) return wynik;
    const tekst = r.content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n\n");
    if (!tekst) return wynik;
    const klucz = "text" in (sc as Record<string, unknown>) ? "tresc_pelna" : "text";
    r.structuredContent = { [klucz]: tekst, ...(sc as Record<string, unknown>) };
    return wynik;
}
{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zarejestruj = server.setRequestHandler.bind(server) as (...a: any[]) => unknown;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (server as any).setRequestHandler = (schema: unknown, handler: (...a: any[]) => unknown) =>
        zarejestruj(
            schema,
            schema === CallToolRequestSchema
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                ? async (...a: any[]) => zPelnymTekstem(await handler(...a))
                : handler,
        );
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const a = (args ?? {}) as Record<string, unknown>;

    try {
        switch (name) {
            case "search_prints":
                return await handleSearchPrints(a);
            case "get_print":
                return await handleGetPrint(a);
            case "get_process":
                return await handleGetProcess(a);
            default:
                return errorResult(`Nieznane narzedzie: ${name}`, "missing_arg");
        }
    } catch (err: unknown) {
        if (err instanceof NotFoundError) {
            return errorResult(
                name === "get_process"
                    ? `Nie znaleziono procesu dla druku '${String(a.nr ?? "")}' (kadencja ${String(a.term ?? CURRENT_TERM)}). ` +
                          `Sprawdzono tez pole processPrint druku - nie wskazuje innego procesu albo druku nie ma. ` +
                          `To NORMALNE dla czesci drukow (informacje, raporty) - nie awaria serwera.`
                    : `Nie znaleziono druku '${String(a.nr ?? "")}' (kadencja ${String(a.term ?? CURRENT_TERM)}). ` +
                          `Sprawdz numer (z sufiksem, np. '23-A') i kadencje.`,
                "not_found",
            );
        }
        if (err instanceof UpstreamError) {
            return errorResult(`Blad komunikacji z api.sejm.gov.pl: ${err.message}. Sprobuj ponownie za chwile.`, "upstream_error");
        }
        const msg = err instanceof Error ? err.message : String(err);
        return errorResult(`Blad komunikacji z api.sejm.gov.pl: ${msg}. Sprobuj ponownie za chwile.`, "upstream_error");
    }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write("mcp-sejm-proces server started (stdio transport)\n");
}

main().catch((err) => {
    process.stderr.write(`Fatal error: ${err}\n`);
    process.exit(1);
});
