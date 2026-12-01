#!/usr/bin/env node
// Offline testy wyszukiwania drukow (1.1.0) + warstwy HTTP na lokalnej atrapie API Sejmu.
// Zgloszenie: search_prints zwracal NAJSTARSZE druki (kolejnosc API), bez sortowania i
// stronicowania - najnowszy druk dalo sie znalezc tylko precyzyjnym tytulem.
// Zero sieci zewnetrznej. Wymaga `npm run build`.

import assert from "node:assert/strict";
import http from "node:http";

// Atrapa API Sejmu: musi dzialac ZANIM zaladujemy dist/api.js (BASE_URL czytany przy imporcie).
let handler = () => [404, "text/plain", ""];
const hits = [];
const srv = http.createServer((req, res) => {
    hits.push(req.url);
    const [status, ct, body] = handler(req);
    res.writeHead(status, { "content-type": ct });
    res.end(body);
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
process.env.SEJM_API_BASE_URL = `http://127.0.0.1:${srv.address().port}`;

const { searchPrints, sortPrints, matchesQuery, normalizeText } = await import("../dist/search.js");
const { fetchPrint, fetchPrintsList, UpstreamError, NotFoundError } = await import("../dist/api.js");
const { buildProcessCitation, formatProcess, buildPrintCitation, formatPrint, formatPrintsSearchResults } =
    await import("../dist/format.js");
const { isValidIsoDate } = await import("../dist/validate.js");

let passed = 0;
async function check(label, fn) {
    try {
        await fn();
        console.log("ok -", label);
        passed++;
    } catch (err) {
        console.error("FAIL -", label);
        console.error("  ", err.message);
        process.exitCode = 1;
    }
}

// Kolejnosc jak w API: od najstarszego.
const LISTA = [
    { number: "1", term: 10, title: "Poselski projekt uchwały w sprawie wicemarszałków.", documentDate: "2023-11-13" },
    { number: "323", term: 10, title: "Poselski projekt ustawy o zmianie ustawy o podatku od towarów i usług.", documentDate: "2024-04-02" },
    { number: "656", term: 10, title: "Rządowy projekt ustawy o zmianie ustawy o podatku od towarów i usług oraz niektórych innych ustaw.", documentDate: "2024-09-11" },
    { number: "3249", term: 10, title: "Sprawozdanie Komisji o rządowym projekcie ustawy o zmianie ustawy o podatku od towarów i usług.", documentDate: "2026-10-21" },
    { number: "3249-A", term: 10, title: "Dodatkowe sprawozdanie Komisji o rządowym projekcie ustawy o zmianie ustawy o podatku od towarów i usług.", documentDate: "2026-10-22" },
    { number: "3423", term: 10, title: "Wniosek Prezydenta RP o ponowne rozpatrzenie ustawy o zmianie ustawy o podatku od towarów i usług.", documentDate: "2026-11-18" },
    { number: "3424", term: 10, title: "Poselski projekt uchwały w sprawie Wieloletnich Ram Finansowych.", documentDate: "2026-11-27" },
];

await check("domyslnie NAJNOWSZE najpierw (a nie kolejnosc API od najstarszego)", () => {
    const r = searchPrints(LISTA, { title: "podatku od towarów", sort: "newest", offset: 0, limit: 3 });
    assert.deepEqual(r.items.map((p) => p.number), ["3423", "3249-A", "3249"]);
    assert.equal(r.totalMatches, 5);
    assert.equal(r.nextOffset, 3);
});

await check("offset stronicuje posortowana liste; ostatnia strona ma nextOffset=null", () => {
    const r = searchPrints(LISTA, { title: "podatku od towarów", sort: "newest", offset: 3, limit: 3 });
    assert.deepEqual(r.items.map((p) => p.number), ["656", "323"]);
    assert.equal(r.nextOffset, null);
});

await check("slowa w dowolnej kolejnosci, bez polskich znakow i wielkosci liter", () => {
    assert.equal(matchesQuery("o podatku od towarów i usług", "USLUG podatku towarow"), true);
    assert.equal(matchesQuery("o podatku od towarów i usług", "akcyzowym"), false);
    assert.equal(normalizeText("Wicemarszałków, Sejmu!"), "wicemarszalkow sejmu");
});

await check("bez title + date_from -> najnowsze druki z zakresu", () => {
    const r = searchPrints(LISTA, { dateFrom: "2026-11-01", sort: "newest", offset: 0, limit: 10 });
    assert.deepEqual(r.items.map((p) => p.number), ["3424", "3423"]);
});

await check("date_to wlacznie", () => {
    const r = searchPrints(LISTA, { dateTo: "2026-10-21", sort: "newest", offset: 0, limit: 10 });
    assert.equal(r.items[0].number, "3249");
});

await check("sort number_desc / number_asc numerycznie (3249-A po 3249, 656 < 3249)", () => {
    assert.deepEqual(sortPrints(LISTA, "number_desc").map((p) => p.number).slice(0, 3), ["3424", "3423", "3249-A"]);
    assert.deepEqual(sortPrints(LISTA, "number_asc").map((p) => p.number).slice(0, 4), ["1", "323", "656", "3249"]);
    assert.equal(sortPrints(LISTA, "oldest")[0].number, "1");
});

await check("isValidIsoDate", () => {
    assert.equal(isValidIsoDate("2026-11-01"), true);
    assert.equal(isValidIsoDate("2026-02-30"), false);
    assert.equal(isValidIsoDate("1.11.2026"), false);
});

await check("formatPrintsSearchResults podaje WSZYSTKIE trafienia, nie tylko pokazane", () => {
    const t = formatPrintsSearchResults(LISTA.slice(0, 2), "x", 3674, { totalMatches: 40, offset: 0, nextOffset: 2 });
    assert.ok(t.includes("Znaleziono 40"), t);
    assert.ok(t.includes("offset=2"), t);
});

await check("URL procesu z WLASCIWA kadencja (do 1.0.0 na sztywno Sejm10)", () => {
    const c = buildProcessCitation({ number: "383", passed: true }, 9);
    assert.ok(c.url.includes("Sejm9.nsf"), c.url);
    assert.equal(c.term, 9);
    assert.ok(formatProcess({ number: "383" }, 9).includes("Sejm9.nsf"));
});

await check("druk: pelne URL-e zalacznikow i proces", () => {
    const p = { number: "23-A", term: 9, title: "T", attachments: ["23-A.pdf"], processPrint: ["23"] };
    const c = buildPrintCitation(p);
    assert.deepEqual(c.attachment_urls, ["https://api.sejm.gov.pl/sejm/term9/prints/23-A/23-A.pdf"]);
    assert.deepEqual(c.process_print, ["23"]);
    assert.ok(c.web_url.includes("Sejm9.nsf"));
    assert.ok(formatPrint(p).includes("https://api.sejm.gov.pl/sejm/term9/prints/23-A/23-A.pdf"));
    assert.ok(formatPrint({ ...p, processPrint: [] }).includes("brak"));
});

// --- warstwa HTTP ---
await check("503 -> jedno ponowienie -> 200", async () => {
    let n = 0;
    handler = () => (++n === 1 ? [503, "text/plain", "upstream connect error"] : [200, "application/json", JSON.stringify({ number: "5", term: 10, title: "ok" })]);
    const p = await fetchPrint(10, "5");
    assert.equal(p.title, "ok");
    assert.equal(n, 2);
});

await check("zapora HTML/200 -> UpstreamError z nazwa zapory (nie SyntaxError)", async () => {
    handler = () => [200, "text/html", "<html><title>Request Rejected</title>The requested URL was rejected.</html>"];
    await assert.rejects(fetchPrint(10, "6"), (e) => e instanceof UpstreamError && /zapora/.test(e.message));
});

await check("404 -> NotFoundError", async () => {
    handler = () => [404, "text/plain", ""];
    await assert.rejects(fetchPrint(10, "7"), (e) => e instanceof NotFoundError);
});

await check("lista drukow nie-tablica -> UpstreamError (nie 'brak wynikow')", async () => {
    handler = () => [200, "application/json", JSON.stringify({ items: [] })];
    await assert.rejects(fetchPrintsList(8), (e) => e instanceof UpstreamError);
});

srv.close();
console.log(`\n${passed} testów przeszło.`);
if (process.exitCode) console.error("FAIL search."); else console.log("OK search.");
