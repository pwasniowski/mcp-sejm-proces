// Klient HTTP do oficjalnego API Sejmu RP (api.sejm.gov.pl). Zero autoryzacji,
// zero limitow dziennych udokumentowanych publicznie (w przeciwienstwie do
// wl-api.mf.gov.pl) - i tak throttlujemy z uprzejmosci, tak jak mcp-isap.

const BASE_URL = "https://api.sejm.gov.pl";
const HTTP_TIMEOUT_MS = 30000;
const DEFAULT_USER_AGENT =
    "mcp-sejm-proces/1.0 (Legal Link, +https://github.com/PiotrWasniowski/mcp-sejm-proces)";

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

/**
 * GET zwracajacy JSON. HTTP 404 (potwierdzone empirycznie - cialo puste, nie
 * JSON z komunikatem) -> NotFoundError. Inne nie-2xx -> UpstreamError.
 */
async function apiGetJson<T>(path: string): Promise<T> {
    return throttled(async () => {
        const url = `${BASE_URL}${path}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
        try {
            const res = await fetch(url, {
                method: "GET",
                headers: { "User-Agent": DEFAULT_USER_AGENT, Accept: "application/json" },
                signal: controller.signal,
            });
            if (res.status === 404) {
                throw new NotFoundError(`404 dla ${path}`);
            }
            if (!res.ok) {
                const body = await res.text();
                throw new UpstreamError(`HTTP ${res.status} ${res.statusText}: ${body.slice(0, 300)}`);
            }
            return (await res.json()) as T;
        } finally {
            clearTimeout(timer);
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
// Cache listy drukow - 1.7MB/3000+ pozycji dla jednej kadencji, nie ma sensu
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
    const data = await apiGetJson<Print[]>(`/sejm/term${term}/prints`);
    printsCache.set(term, { data, fetchedAt: Date.now() });
    return data;
}

export async function fetchPrint(term: number, nr: string): Promise<Print> {
    return apiGetJson<Print>(`/sejm/term${term}/prints/${encodeURIComponent(nr)}`);
}

export async function fetchProcess(term: number, nr: string): Promise<Process> {
    return apiGetJson<Process>(`/sejm/term${term}/processes/${encodeURIComponent(nr)}`);
}
