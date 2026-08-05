#!/usr/bin/env node
// MCP server - polski proces legislacyjny (druki sejmowe + etapy procesu)
// przez oficjalne, bezplatne API Sejmu RP (api.sejm.gov.pl).
//
// Endpoint: https://api.sejm.gov.pl/sejm
// Dokumentacja: https://api.sejm.gov.pl/
//
// Tooly:
//   - search_prints  - druki po fragmencie tytulu (filtrowanie lokalne)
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
import { isValidTerm, isValidPrintNumber, normalizePrintNumber, CURRENT_TERM } from "./validate.js";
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
            "Szuka druków sejmowych po fragmencie tytułu (case-insensitive, polskie znaki). " +
            "API Sejmu nie filtruje po swojej stronie - ten tool ściąga pełną listę druków " +
            "danej kadencji (ok. 1.7MB, kilka tysięcy pozycji) i filtruje lokalnie, więc " +
            "pierwsze wywołanie w sesji jest wolniejsze niż kolejne (cache 10 min). " +
            "Bledy: `missing_arg`, `invalid_term`, `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                title: {
                    type: "string",
                    description: "Fragment tytułu druku do wyszukania.",
                },
                term: {
                    type: "number",
                    description: `Kadencja Sejmu. Domyślnie ${CURRENT_TERM} (aktualna, od 13.11.2023).`,
                },
                limit: {
                    type: "number",
                    description: "Maks liczba wyników (1-50). Domyślnie 10.",
                    minimum: 1,
                    maximum: 50,
                },
            },
            required: ["title"],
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

1. \`search_prints\` - masz tylko fragment tematu/tytulu, szukasz numeru druku.
2. \`get_print\` - masz juz numer druku, chcesz metadane (tytul, daty, PDF).
3. \`get_process\` - masz numer druku, chcesz wiedziec co sie z nim stalo: etapy, glosowania, czy przeszedl, jaki akt z tego wyszedl (ELI).

## Domykanie petli z mcp-isap

\`get_process\` zwraca pole \`ELI\` gdy proces zakonczyl sie publikacja aktu (np. "DU/2024/1635"). To jest DOKLADNIE ten identyfikator, ktory przyjmuje \`mcp-isap.get_act\` / \`mcp-isap.get_act_text\` - jesli user pyta o aktualny tekst albo status obowiazywania wynikowej ustawy, przekaz to ELI do mcp-isap, NIE zgaduj z pamieci.

## Twarde ograniczenia

- Nie kazdy druk ma wlasny proces - 404 na \`get_process\` dla istniejacego druku jest NORMALNE (np. pisma dodatkowe, niektore raporty). To nie jest blad tego serwera.
- \`passed: false\` NIE zawsze znaczy "odrzucony przez Sejm" - dla dokumentow typu "informacja rzadowa" czy "lista kandydatow" to pole moze byc false, bo takie dokumenty nie "przechodza" w sensie ustawodawczym. Sprawdz \`documentType\` zanim zinterpretujesz \`passed\`.
- \`search_prints\` sciaga PELNA liste drukow danej kadencji (kilka tysiecy pozycji, ~1.7MB) i filtruje LOKALNIE - pierwsze wywolanie w sesji jest wolniejsze. Wynik cache'owany 10 minut per kadencja.
- Numer druku moze miec sufiks (np. "23-A" dla pisma dodatkowego do druku 23) - to NIE jest ten sam dokument co "23".
- Kadencja domyslna to ${CURRENT_TERM} (aktualna od 13.11.2023) - zmieni sie po kolejnych wyborach, sprawdz czy to nadal aktualne zamiast przyjmowac to na wiare z pamieci.

## Iteracja po bledach

Tool zwraca \`isError: true\` + tekst z prefixem \`[code]\`. Kody:
- \`missing_arg\` - brakujacy wymagany parametr.
- \`invalid_term\` - kadencja nie jest dodatnia liczba calkowita w sensownym zakresie.
- \`invalid_print_number\` - zly format numeru druku (oczekiwane: cyfry, opcjonalnie '-' + 1-4 znaki).
- \`not_found\` - HTTP 404 z API Sejmu. Dla \`get_process\` to MOZE oznaczac po prostu "ten druk nie ma procesu", nie awarie.
- \`upstream_error\` - inny blad komunikacji (timeout, 5xx). Retry raz przed surface do uzytkownika.

## Styl odpowiedzi

- Cytuj z numerem druku i kadencja: "druk nr 383 (kadencja 9)".
- Dla ELI wynikowego aktu, zawsze podaj rowniez display_address (np. "Dz.U. 2024 poz. 1635"), nie tylko goly identyfikator.
- NIE wymyslaj etapow procesu ani tresci drukow - wszystko z \`structuredContent.citations\`.`;

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------

type ErrorCode =
    | "missing_arg"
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
    if (typeof args.title !== "string" || !args.title.trim()) {
        return errorResult("parametr 'title' jest wymagany (niepusty fragment tytułu).", "missing_arg");
    }
    const termResult = resolveTerm(args);
    if ("error" in termResult) return termResult.error;
    const { term } = termResult;
    const limit = typeof args.limit === "number" ? Math.min(50, Math.max(1, Math.floor(args.limit))) : 10;

    const all = await fetchPrintsList(term);
    const needle = args.title.trim().toLocaleLowerCase("pl-PL");
    const matches = all.filter((p) => p.title?.toLocaleLowerCase("pl-PL").includes(needle));
    const top = matches.slice(0, limit);

    return {
        content: [{ type: "text" as const, text: formatPrintsSearchResults(top, args.title, all.length) }],
        structuredContent: {
            citations: top.map(buildPrintCitation),
            total_matches: matches.length,
            total_searched: all.length,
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

    const process = await fetchProcess(term, nr);
    return {
        content: [{ type: "text" as const, text: formatProcess(process, term) }],
        structuredContent: { citations: [buildProcessCitation(process, term)] },
    };
}

// ---------------------------------------------------------------------------
// Server wiring
// ---------------------------------------------------------------------------

const server = new Server(
    { name: "mcp-sejm-proces", version: "1.0.0" },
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
                `Nie znaleziono zasobu dla druku '${String(a.nr ?? "")}'. Dla get_process to moze ` +
                    `oznaczac, ze ten druk nie zainicjowal wlasnego procesu - sprawdz get_print, ` +
                    `pole 'processPrint' moze wskazywac inny numer.`,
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
