import type { Print } from "./api.js";
export type PrintSort = "newest" | "oldest" | "number_desc" | "number_asc";
export declare const PRINT_SORTS: readonly PrintSort[];
/** Male litery, bez polskich znakow i interpunkcji - "Podatku od towarow" == "podatku od towarów". */
export declare function normalizeText(s: string): string;
/** Kazde slowo zapytania musi wystapic w tytule (kolejnosc dowolna, fragment slowa wystarczy). */
export declare function matchesQuery(title: string | undefined, query: string): boolean;
/** Data, po ktorej sortujemy "najnowsze": data dokumentu, a gdy jej brak - data wplywu. */
export declare function printDate(p: Print): string;
export declare function sortPrints(prints: Print[], sort: PrintSort): Print[];
export interface PrintQuery {
    title?: string;
    dateFrom?: string;
    dateTo?: string;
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
export declare function searchPrints(all: Print[], q: PrintQuery): PrintSearchResult;
//# sourceMappingURL=search.d.ts.map