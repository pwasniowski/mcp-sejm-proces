// Klient HTTP do oficjalnego API Sejmu RP (api.sejm.gov.pl). Zero autoryzacji,
// zero limitow dziennych udokumentowanych publicznie (w przeciwienstwie do
// wl-api.mf.gov.pl) - i tak throttlujemy z uprzejmosci, tak jak mcp-isap.

// SEJM_API_BASE_URL nadpisuje zrodlo (testy offline na lokalnej atrapie).
const BASE_URL = (process.env.SEJM_API_BASE_URL ?? "https://api.sejm.gov.pl").replace(/\/+$/, "");
export const PUBLIC_API_URL = "https://api.sejm.gov.pl";
const HTTP_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
    "mcp-sejm-proces/1.1 (Legal Link, +https://github.com/pwasniowski/mcp-sejm-proces)";

const MIN_INTERVAL_MS = 400;
let lastRequestAt = 0;
async function throttled<T>(fn: () => Promise<T>): Promise<T> {
    const wait = Math.max(0, MIN_INTERVAL_MS - (Date.now() - lastRequestAt));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    return fn();
}

export class NotFoundError extends Error {}
export class UpstreamError extends Error {}

// api.sejm.gov.pl chwilowo oddaje 503 "upstream connect error ... reset before headers"
// (zmierzone 2026-12-01; to samo zapytanie chwile pozniej: 200). GET jest idempotentny -
// jedno ponowienie NOWYM polaczeniem (zly stan bywa przypiety do polaczenia keep-alive).
const RETRY_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 1000;

async function fetchOnce(url: string, fresh: boolean): Promise<{ status: number; statusText: string; contentType: string; body: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            method: "GET",
            headers: {
                "User-Agent": DEFAULT_USER_AGENT,
                Accept: "application/json",
                ...(fresh && { Connection: "close" }),
            },
            signal: controller.signal,
        });
        const body = await res.text();
        return { status: res.status, statusText: res.statusText, contentType: res.headers.get("content-type") ?? "", body };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * GET zwracajacy JSON. HTTP 404 (potwierdzone empirycznie - cialo puste, nie
 * JSON z komunikatem) -> NotFoundError. Inne nie-2xx, HTML zamiast JSON (zapora
 * "Request Rejected") i uszkodzony JSON -> UpstreamError.
 */
async function apiGetJson<T>(path: string): Promise<T> {
    return throttled(async () => {
        const url = `${BASE_URL}${path}`;
        let res;
        try {
            res = await fetchOnce(url, false);
        } catch (e) {
            if (!(e instanceof Error) || e.name !== "TypeError") throw e; // timeout: bez ponowienia
            await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
            res = await fetchOnce(url, true);
        }
        if (RETRY_STATUSES.has(res.status)) {
            await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
            res = await fetchOnce(url, true);
        }
        if (res.status === 404) {
            throw new NotFoundError(`404 dla ${path}`);
        }
        if (res.status < 200 || res.status >= 300) {
            throw new UpstreamError(`HTTP ${res.status} ${res.statusText}: ${res.body.slice(0, 300)}`);
        }
        if (!res.contentType.toLowerCase().includes("json")) {
            const zapora = /Request Rejected|The requested URL was rejected/i.test(res.body);
            throw new UpstreamError(
                zapora
                    ? `zapora api.sejm.gov.pl odrzucila zapytanie (strona HTML "Request Rejected" zamiast danych): ${path}`
                    : `api.sejm.gov.pl oddal ${res.contentType || "nieznany typ"} zamiast JSON: ${path}`,
            );
        }
        try {
            return JSON.parse(res.body) as T;
        } catch {
            throw new UpstreamError(`api.sejm.gov.pl oddal uszkodzony JSON: ${path}`);
        }
    });
}

// ---------------------------------------------------------------------------
// Typy odpowiedzi (potwierdzone na zywym API 2026-08-05)
// ---------------------------------------------------------------------------

export interface Print {
    number: string;
    term: number;
    title: string;
    documentDate?: string;
    deliveryDate?: string;
    changeDate?: string;
    attachments?: string[];
    processPrint?: string[];
}

export interface ProcessStage {
    date?: string;
    stageName?: string;
    stageType?: string;
    printNumber?: string;
    children?: ProcessStage[];
    [key: string]: unknown;
}

export interface EliLink {
    href: string;
    rel: string;
}

export interface Process {
    number: string;
    term?: number;
    title?: string;
    description?: string;
    documentType?: string;
    documentTypeEnum?: string;
    processStartDate?: string;
    closureDate?: string;
    passed?: boolean;
    ELI?: string;
    displayAddress?: string;
    address?: string;
    rclLink?: string;
    rclNum?: string;
    links?: EliLink[];
    stages?: ProcessStage[];
    printsConsideredJointly?: string[];
}

// ---------------------------------------------------------------------------
// Cache listy drukow - ~2MB/3600+ pozycji (kadencja 10, 2026-12) dla jednej kadencji, nie ma sensu
// sciagac tego na kazde wyszukiwanie w tej samej sesji procesu. TTL krotki
// (10 min), bo lista rosnie w czasie (nowe druki wplywaja regularnie) - to
// NIE jest dane, ktore mozna cache'owac "na zawsze".
// ---------------------------------------------------------------------------

const PRINTS_CACHE_TTL_MS = 10 * 60 * 1000;
const printsCache = new Map<number, { data: Print[]; fetchedAt: number }>();

export async function fetchPrintsList(term: number): Promise<Print[]> {
    const cached = printsCache.get(term);
    if (cached && Date.now() - cached.fetchedAt < PRINTS_CACHE_TTL_MS) {
        return cached.data;
    }
    // Zmierzone 2026-12-01: /prints IGNORUJE limit, offset i title - zawsze oddaje pelna
    // liste; dziala tylko sort/sort_by. Dlatego filtr, sortowanie i stronicowanie sa lokalne
    // (search.ts) na liscie z cache.
    const data = await apiGetJson<Print[]>(`/sejm/term${term}/prints`);
    if (!Array.isArray(data)) {
        throw new UpstreamError(`api.sejm.gov.pl oddal liste drukow w nieznanym ukladzie (nie tablica): /sejm/term${term}/prints`);
    }
    printsCache.set(term, { data, fetchedAt: Date.now() });
    return data;
}

/** Publiczny URL zalacznika druku (PDF/DOCX) w API Sejmu. */
export function printAttachmentUrl(term: number, nr: string, fileName: string): string {
    return `${PUBLIC_API_URL}/sejm/term${term}/prints/${encodeURIComponent(nr)}/${encodeURIComponent(fileName)}`;
}

export async function fetchPrint(term: number, nr: string): Promise<Print> {
    return apiGetJson<Print>(`/sejm/term${term}/prints/${encodeURIComponent(nr)}`);
}

export async function fetchProcess(term: number, nr: string): Promise<Process> {
    return apiGetJson<Process>(`/sejm/term${term}/processes/${encodeURIComponent(nr)}`);
}
