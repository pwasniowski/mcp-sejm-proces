#!/usr/bin/env node
// Offline testy - walidacja + formatowanie na fixture'ach zapisanych z
// realnych odpowiedzi api.sejm.gov.pl (2026-08-05). Zero sieci. Wymaga
// `npm run build`.

import assert from "node:assert/strict";

import { isValidTerm, isValidPrintNumber, normalizePrintNumber, CURRENT_TERM } from "../dist/validate.js";
import {
    buildPrintCitation,
    buildProcessCitation,
    formatPrint,
    formatPrintsSearchResults,
    formatProcess,
} from "../dist/format.js";

let passed = 0;
function check(label, fn) {
    try {
        fn();
        console.log("ok -", label);
        passed++;
    } catch (err) {
        console.error("FAIL -", label);
        console.error("  ", err.message);
        process.exitCode = 1;
    }
}

// --- Walidacja kadencji ---
check("CURRENT_TERM to 10 (kadencja aktualna od 13.11.2023)", () => {
    assert.equal(CURRENT_TERM, 10);
});

check("Kadencja 10 jest poprawna", () => {
    assert.equal(isValidTerm(10), true);
});

check("Kadencja 0 odrzucona", () => {
    assert.equal(isValidTerm(0), false);
});

check("Kadencja ujemna odrzucona", () => {
    assert.equal(isValidTerm(-5), false);
});

check("Kadencja nie-calkowita (9.5) odrzucona", () => {
    assert.equal(isValidTerm(9.5), false);
});

check("Kadencja 999 odrzucona (poza sensownym zakresem)", () => {
    assert.equal(isValidTerm(999), false);
});

// --- Walidacja numeru druku ---
check("Numer druku '383' (podstawowy) poprawny", () => {
    assert.equal(isValidPrintNumber("383"), true);
});

check("Numer druku '23-A' (pismo dodatkowe, potwierdzone na zywym API) poprawny", () => {
    assert.equal(isValidPrintNumber("23-A"), true);
});

check("Numer druku '383-001' (z dokumentacji Sejm API) poprawny", () => {
    assert.equal(isValidPrintNumber("383-001"), true);
});

check("Numer druku z myslnikiem bez nastepujacych znakow odrzucony", () => {
    assert.equal(isValidPrintNumber("383-"), false);
});

check("Numer druku bez cyfr odrzucony", () => {
    assert.equal(isValidPrintNumber("ABC"), false);
});

check("normalizePrintNumber usuwa biale znaki z krajow", () => {
    assert.equal(normalizePrintNumber("  383  "), "383");
});

// --- Fixture: druk 1, kadencja 10 (realna odpowiedz z 2026-08-05) ---
const fixturePrint = {
    number: "1",
    term: 10,
    title: "Poselski projekt uchwały w sprawie ustalenia liczby wicemarszałków Sejmu Rzeczypospolitej Polskiej.",
    deliveryDate: "2023-11-13",
    documentDate: "2023-11-13",
    changeDate: "2023-11-16T13:04:27",
    attachments: ["1.pdf"],
    processPrint: ["1"],
};

check("buildPrintCitation zwraca title/url/print_number/term", () => {
    const c = buildPrintCitation(fixturePrint);
    assert.equal(c.print_number, "1");
    assert.equal(c.term, 10);
    assert.equal(c.document_date, "2023-11-13");
    assert.ok(c.url.includes("term10/prints/1"));
});

check("formatPrint zawiera tytuł i numer druku", () => {
    const text = formatPrint(fixturePrint);
    assert.ok(text.includes("DRUK SEJMOWY 1"));
    assert.ok(text.includes("wicemarszałków"));
    assert.ok(text.includes("1.pdf"));
});

check("formatPrintsSearchResults z pustą listą informuje o braku wyników", () => {
    const text = formatPrintsSearchResults([], "coś czego nie ma", 3184);
    assert.ok(text.includes("Nie znaleziono"));
    assert.ok(text.includes("3184"));
});

check("formatPrintsSearchResults z wynikami wylicza numery druków", () => {
    const text = formatPrintsSearchResults([fixturePrint], "wicemarszałków", 3184);
    assert.ok(text.includes("[1]"));
    assert.ok(text.includes("Znaleziono 1"));
});

// --- Fixture: proces dla druku 383, kadencja 9 (realna odpowiedz z 2026-08-05,
// PRZYJETY, z ELI wynikowego aktu) ---
const fixtureProcessPassed = {
    number: "383",
    ELI: "DU/2020/1175",
    address: "WDU20200001175",
    displayAddress: "Dz.U. 2020 poz. 1175",
    documentType: "projekt ustawy",
    documentTypeEnum: "BILL",
    closureDate: "2020-05-28",
    processStartDate: "2020-05-25",
    passed: true,
    rclLink: "https://legislacja.rcl.gov.pl/getIdFromLegislacja?number=RM-10-45-20",
    rclNum: "RM-10-45-20",
    stages: [
        { date: "2020-05-25", stageName: "Projekt wpłynął do Sejmu", stageType: "Start" },
        {
            date: "2020-05-25",
            stageName: "Skierowano do I czytania w komisjach",
            stageType: "ReadingReferral",
            children: [{ date: "2020-05-25", stageName: "Skierowanie", stageType: "Referral" }],
        },
    ],
};

check("buildProcessCitation (PRZYJETY) zwraca eli/display_address/passed=true", () => {
    const c = buildProcessCitation(fixtureProcessPassed, 9);
    assert.equal(c.passed, true);
    assert.equal(c.eli, "DU/2020/1175");
    assert.equal(c.display_address, "Dz.U. 2020 poz. 1175");
    assert.equal(c.print_number, "383");
});

check("formatProcess (PRZYJETY) pokazuje status PRZYJĘTY i ELI", () => {
    const text = formatProcess(fixtureProcessPassed, 9);
    assert.ok(text.includes("PRZYJĘTY"));
    assert.ok(text.includes("DU/2020/1175"));
    assert.ok(text.includes("Dz.U. 2020 poz. 1175"));
    assert.ok(text.includes("mcp-isap"));
});

check("formatProcess (PRZYJETY) zawiera zagniezdzone etapy (children)", () => {
    const text = formatProcess(fixtureProcessPassed, 9);
    assert.ok(text.includes("Skierowano do I czytania"));
    assert.ok(text.includes("Skierowanie"));
});

// --- Fixture: proces dla druku 300, kadencja 10 (realna odpowiedz z
// 2026-08-05, passed:false, BEZ ELI - "informacja innych organow", nie blad) ---
const fixtureProcessNotPassed = {
    number: "300",
    documentType: "informacja innych organów",
    passed: false,
    stages: [],
};

check("buildProcessCitation (NIE PRZYJETY typu informacyjnego) nie ma eli", () => {
    const c = buildProcessCitation(fixtureProcessNotPassed, 10);
    assert.equal(c.passed, false);
    assert.equal(c.eli, undefined);
});

check("formatProcess (informacja, passed:false) NIE twierdzi że to odrzucenie ustawy", () => {
    const text = formatProcess(fixtureProcessNotPassed, 10);
    assert.ok(text.includes("NIE PRZYJĘTY"));
    assert.ok(text.includes("Brak ELI"));
    // Nie powinno byc slowa "odrzucony" - to zbyt mocne dla dokumentu typu informacyjnego.
    assert.ok(!/odrzucon/i.test(text));
});

console.log(`\n${passed} testów przeszło.`);
if (process.exitCode) {
    console.error("FAIL offline - patrz błędy wyżej.");
} else {
    console.log("OK offline.");
}
