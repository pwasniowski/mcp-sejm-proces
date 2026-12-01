// Walidacja parametrow PRZED wyslaniem zapytania do API Sejmu - zeby literowka
// nie kosztowala niepotrzebnego zapytania sieciowego (ten sam powod co w
// mcp-wl-vat, choc tutaj nie ma dziennego limitu - to tylko higiena).

export const CURRENT_TERM = 10; // kadencja X, od 13.11.2023. Zmieni sie po kolejnych wyborach.

/**
 * Kadencje Sejmu numerowane od 1 (PRL/III RP - konwencja Sejm API liczy od
 * Sejmu Kontraktowego 1989 jako X kadencji... nie, liczy od 1 kadencji III RP
 * 1991). Nie ma sensu przyjmowac gornej granicy sztywno rownej CURRENT_TERM,
 * bo API by odrzucilo przyszla kadencje 404-em i tak - ale odrzucamy oczywiste
 * smieci (0, liczby ujemne, nie-calkowite) zanim wyslemy zapytanie.
 */
export function isValidTerm(term: number): boolean {
    return Number.isInteger(term) && term >= 1 && term <= 30;
}

/**
 * Numer druku sejmowego. Formaty potwierdzone na zywym API:
 * "1", "23", "383" (podstawowy), "23-A" (dodatkowe pismo/zalacznik do druku
 * 23), "383-001" (jak w dokumentacji Sejm API). Wzor: cyfry, opcjonalnie
 * myslnik + 1-3 znaki alfanumeryczne.
 */
export function isValidPrintNumber(nr: string): boolean {
    return /^\d+(-[A-Za-z0-9]{1,4})?$/.test(nr.trim());
}

export function normalizePrintNumber(nr: string): string {
    return nr.trim();
}

/** Data YYYY-MM-DD, ktora istnieje w kalendarzu (2026-02-30 odrzucona). */
export function isValidIsoDate(s: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
