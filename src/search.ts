// Lokalne wyszukiwanie, sortowanie i stronicowanie listy drukow.
//
// API Sejmu dla /sejm/term{N}/prints ignoruje limit/offset/title (zmierzone 2026-12-01),
// a lista przychodzi od NAJSTARSZEGO druku. Do 1.0.0 search_prints bral pierwsze `limit`
// trafien w tej kolejnosci - czyli zawsze najstarsze druki kadencji, a najnowszy projekt
// dalo sie znalezc tylko przy bardzo precyzyjnym tytule.

import type { Print } from "./api.js";

export type PrintSort = "newest" | "oldest" | "number_desc" | "number_asc";
export const PRINT_SORTS: readonly PrintSort[] = ["newest", "oldest", "number_desc", "number_asc"];

/** Male litery, bez polskich znakow i interpunkcji - "Podatku od towarow" == "podatku od towarów". */
export function normalizeText(s: string): string {
    return s
        .toLocaleLowerCase("pl-PL")
        .replace(/ł/g, "l")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

/** Kazde slowo zapytania musi wystapic w tytule (kolejnosc dowolna, fragment slowa wystarczy). */
export function matchesQuery(title: string | undefined, query: string): boolean {
    const words = normalizeText(query).split(" ").filter(Boolean);
    if (words.length === 0) return true;
    const hay = normalizeText(title ?? "");
    return words.every((w) => hay.includes(w));
}

/** "383" -> [383, ""], "23-A" -> [23, "A"] - do sortowania numerycznego. */
function numberKey(nr: string): [number, string] {
    const m = nr.match(/^(\d+)(?:-(.*))?$/);
    return m ? [parseInt(m[1], 10), m[2] ?? ""] : [Number.MAX_SAFE_INTEGER, nr];
}

function compareNumber(a: Print, b: Print): number {
    const [na, sa] = numberKey(a.number);
    const [nb, sb] = numberKey(b.number);
    return na - nb || sa.localeCompare(sb);
}

/** Data, po ktorej sortujemy "najnowsze": data dokumentu, a gdy jej brak - data wplywu. */
export function printDate(p: Print): string {
    return p.documentDate ?? p.deliveryDate ?? "";
}

export function sortPrints(prints: Print[], sort: PrintSort): Print[] {
    const out = [...prints];
    switch (sort) {
        case "newest":
            // remis daty -> wyzszy numer (pozniej zarejestrowany) najpierw
            return out.sort((a, b) => printDate(b).localeCompare(printDate(a)) || compareNumber(b, a));
        case "oldest":
            return out.sort((a, b) => printDate(a).localeCompare(printDate(b)) || compareNumber(a, b));
        case "number_desc":
            return out.sort((a, b) => compareNumber(b, a));
        case "number_asc":
            return out.sort(compareNumber);
    }
}

export interface PrintQuery {
    title?: string;
    dateFrom?: string; // YYYY-MM-DD, wlacznie
    dateTo?: string; // YYYY-MM-DD, wlacznie
    sort: PrintSort;
    offset: number;
    limit: number;
}

export interface PrintSearchResult {
    items: Print[];
    totalMatches: number;
    totalSearched: number;
    offset: number;
    nextOffset: number | null;
}

export function searchPrints(all: Print[], q: PrintQuery): PrintSearchResult {
    const matches = all.filter((p) => {
        if (q.title && !matchesQuery(p.title, q.title)) return false;
        const d = printDate(p);
        if (q.dateFrom && (!d || d < q.dateFrom)) return false;
        if (q.dateTo && (!d || d.slice(0, 10) > q.dateTo)) return false;
        return true;
    });
    const sorted = sortPrints(matches, q.sort);
    const items = sorted.slice(q.offset, q.offset + q.limit);
    const end = q.offset + items.length;
    return {
        items,
        totalMatches: matches.length,
        totalSearched: all.length,
        offset: q.offset,
        nextOffset: end < matches.length ? end : null,
    };
}
