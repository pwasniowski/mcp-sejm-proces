// Formatowanie odpowiedzi - ten sam kontrakt structuredContent.citations co
// reszta fleetu, z polami sensownymi dla domeny procesu legislacyjnego.

import type { Print, Process, ProcessStage } from "./api.js";

export interface PrintCitation {
    title: string;
    url: string;
    print_number: string;
    term: number;
    document_date?: string;
}

export interface ProcessCitation {
    title: string;
    url: string;
    print_number: string;
    passed?: boolean;
    eli?: string;
    display_address?: string;
    rcl_link?: string;
}

function sejmPrintUrl(term: number, nr: string): string {
    return `https://www.sejm.gov.pl/Sejm10.nsf/PrzebiegProc.xsp?nr=${encodeURIComponent(nr)}`;
}

export function buildPrintCitation(print: Print): PrintCitation {
    return {
        title: print.title,
        url: `https://api.sejm.gov.pl/sejm/term${print.term}/prints/${print.number}`,
        print_number: print.number,
        term: print.term,
        document_date: print.documentDate,
    };
}

export function formatPrint(print: Print): string {
    const attachments = print.attachments?.length ? print.attachments.join(", ") : "brak";
    return `=== DRUK SEJMOWY ${print.number} (kadencja ${print.term}) ===

Tytuł        : ${print.title}
Data dokumentu: ${print.documentDate ?? "brak"}
Data wpływu   : ${print.deliveryDate ?? "brak"}
Ostatnia zmiana: ${print.changeDate ?? "brak"}
Załączniki (PDF): ${attachments}
Powiązany proces: ${print.processPrint?.join(", ") ?? "brak - ten druk może nie mieć własnego procesu"}

URL API: https://api.sejm.gov.pl/sejm/term${print.term}/prints/${print.number}`;
}

export function formatPrintsSearchResults(prints: Print[], query: string, total: number): string {
    if (prints.length === 0) {
        return `Nie znaleziono druków zawierających "${query}" w tytule (przeszukano ${total} druków tej kadencji).`;
    }
    const lines = prints
        .map((p) => `  [${p.number}] ${p.title} (${p.documentDate ?? "brak daty"})`)
        .join("\n");
    return `Znaleziono ${prints.length} druków zawierających "${query}" w tytule (z ${total} przeszukanych):\n\n${lines}`;
}

function flattenStages(stages: ProcessStage[] | undefined, depth = 0): string[] {
    if (!stages) return [];
    const lines: string[] = [];
    for (const s of stages) {
        const indent = "  ".repeat(depth + 1);
        const date = s.date ? `${s.date} - ` : "";
        lines.push(`${indent}${date}${s.stageName ?? s.stageType ?? "(etap bez nazwy)"}`);
        if (s.children) lines.push(...flattenStages(s.children, depth + 1));
    }
    return lines;
}

export function buildProcessCitation(process: Process, term: number): ProcessCitation {
    return {
        title: process.title ?? process.description ?? `Proces dla druku ${process.number}`,
        url: sejmPrintUrl(term, process.number),
        print_number: process.number,
        passed: process.passed,
        eli: process.ELI,
        display_address: process.displayAddress,
        rcl_link: process.rclLink,
    };
}

export function formatProcess(process: Process, term: number): string {
    const stagesText = flattenStages(process.stages).join("\n") || "brak zarejestrowanych etapów";
    const statusLine = process.passed === true
        ? "✅ PRZYJĘTY"
        : process.passed === false
          ? "❌ NIE PRZYJĘTY / w toku bez przyjęcia"
          : "status nieznany";

    const eliLine = process.ELI
        ? `ELI wynikowego aktu: ${process.ELI} (${process.displayAddress ?? "brak adresu"}) - ` +
          `sprawdź aktualny status w mcp-isap (get_act z tym ELI)`
        : "Brak ELI - proces nie zakończył się publikacją aktu (albo dokument nie jest tego typu, np. informacja/sprawozdanie).";

    return `=== PROCES LEGISLACYJNY - druk ${process.number} (kadencja ${term}) ===

Status       : ${statusLine}
Typ dokumentu: ${process.documentType ?? "brak"}
Data wpływu  : ${process.processStartDate ?? "brak"}
Data zamknięcia: ${process.closureDate ?? "brak (proces w toku albo niezakonczony formalnym zamknieciem)"}
${eliLine}
RCL: ${process.rclLink ?? "brak"}${process.rclNum ? ` (${process.rclNum})` : ""}
${process.printsConsideredJointly?.length ? `Rozpatrywany łącznie z drukami: ${process.printsConsideredJointly.join(", ")}\n` : ""}
Etapy procesu:
${stagesText}

URL sejm.gov.pl: ${sejmPrintUrl(term, process.number)}`;
}
