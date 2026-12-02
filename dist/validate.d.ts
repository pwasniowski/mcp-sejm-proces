export declare const CURRENT_TERM = 10;
/**
 * Kadencje Sejmu numerowane od 1 (PRL/III RP - konwencja Sejm API liczy od
 * Sejmu Kontraktowego 1989 jako X kadencji... nie, liczy od 1 kadencji III RP
 * 1991). Nie ma sensu przyjmowac gornej granicy sztywno rownej CURRENT_TERM,
 * bo API by odrzucilo przyszla kadencje 404-em i tak - ale odrzucamy oczywiste
 * smieci (0, liczby ujemne, nie-calkowite) zanim wyslemy zapytanie.
 */
export declare function isValidTerm(term: number): boolean;
/**
 * Numer druku sejmowego. Formaty potwierdzone na zywym API:
 * "1", "23", "383" (podstawowy), "23-A" (dodatkowe pismo/zalacznik do druku
 * 23), "383-001" (jak w dokumentacji Sejm API). Wzor: cyfry, opcjonalnie
 * myslnik + 1-3 znaki alfanumeryczne.
 */
export declare function isValidPrintNumber(nr: string): boolean;
export declare function normalizePrintNumber(nr: string): string;
/** Data YYYY-MM-DD, ktora istnieje w kalendarzu (2026-02-30 odrzucona). */
export declare function isValidIsoDate(s: string): boolean;
//# sourceMappingURL=validate.d.ts.map