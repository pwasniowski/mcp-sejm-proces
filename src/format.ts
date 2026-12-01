// Formatowanie odpowiedzi - ten sam kontrakt structuredContent.citations co
// reszta fleetu, z polami sensownymi dla domeny procesu legislacyjnego.

import { printAttachmentUrl } from "./api.js";
import type { Print, Process, ProcessStage } from "./api.js";

export interface PrintCitation {
    title: string;
    url: string;
    web_url: string;
    print_number: string;
    term: number;
    document_date?: string;
    delivery_date?: string;
    attachment_urls?: string[];
    process_print?: string[];
}

export interface ProcessCitation {
    title: string;
    url: string;
    print_number: string;
    term: number;
    passed?: boolean;
    eli?: string;
    display_address?: string;
    rcl_link?: string;
}

// Strony sejm.gov.pl sa per kadencja ("Sejm9.nsf", "Sejm10.nsf"). Do 1.0.0 URL procesu
// byl na sztywno "Sejm10.nsf" - dla procesu z kadencji 9 prowadzil do INNEGO procesu
// o tym samym numerze w kadencji 10.
export function sejmProcessUrl(term: number, nr: string): string {
    return `https://www.sejm.gov.pl/Sejm${term}.nsf/PrzebiegProc.xsp?nr=${encodeURIComponent(nr)}`;
}

export function sejmPrintWebUrl(term: number, nr: string): string {
    return `https://www.sejm.gov.pl/Sejm${term}.nsf/druk.xsp?nr=${encodeURIComponent(nr)}`;
}

export function buildPrintCitation(print: Print): PrintCitation {
    return {
        title: print.title,
        url: `https://api.sejm.gov.pl/sejm/term${print.term}/prints/${encodeURIComponent(print.number)}`,
        web_url: sejmPrintWebUrl(print.term, print.number),
        print_number: print.number,
        term: print.term,
        document_date: print.documentDate,
        delivery_date: print.deliveryDate,
        ...(print.attachments?.length && {
            attachment_urls: print.attachments.map((f) => printAttachmentUrl(print.term, print.number, f)),
        }),
        ...(print.processPrint?.length && { process_print: print.processPrint }),
    };
}

export function formatPrint(print: Print): string {
    const attachments = print.attachments?.length
        ? "\n" + print.attachments.map((f) => `  - ${f}: ${printAttachmentUrl(print.term, print.number, f)}`).join("\n")
        : "brak";
    const process = print.processPrint?.length
        ? `${print.processPrint.join(", ")} (get_process z tym numerem)`
        : "brak - ten druk może nie mieć własnego procesu";
    return `=== DRUK SEJMOWY ${print.number} (kadencja ${print.term}) ===

Tytuł        : ${print.title}
Data dokumentu: ${print.documentDate ?? "brak"}
Data wpływu   : ${print.deliveryDate ?? "brak"}
Ostatnia zmiana: ${print.changeDate ?? "brak"}
Załączniki   : ${attachments}
Powiązany proces: ${process}

URL API: https://api.sejm.gov.pl/sejm/term${print.term}/prints/${encodeURIComponent(print.number)}
URL sejm.gov.pl: ${sejmPrintWebUrl(print.term, print.number)}`;
}

export function formatPrintsSearchResults(
    prints: Print[],
    query: string | undefined,
    total: number,
    meta: { totalMatches?: number; offset?: number; nextOffset?: number | null; sortLabel?: string; filters?: string } = {},
): string {
    const what = query ? `zawierających "${query}" w tytule` : "spełniających kryteria";
    const totalMatches = meta.totalMatches ?? prints.length;
    if (prints.length === 0) {
        return totalMatches > 0
            ? `Brak druków na tej stronie (offset ${meta.offset ?? 0}) - wszystkich trafień jest ${totalMatches}.`
            : `Nie znaleziono druków ${what}${meta.filters ? ` (${meta.filters})` : ""} (przeszukano ${total} druków tej kadencji).`;
    }
    const lines = prints
        .map((p) => `  [${p.number}] ${p.title} (${p.documentDate ?? "brak daty"})`)
        .join("\n");
    const from = (meta.offset ?? 0) + 1;
    const to = (meta.offset ?? 0) + prints.length;
    const head =
        `Znaleziono ${totalMatches} druków ${what}${meta.filters ? ` (${meta.filters})` : ""} ` +
        `(z ${total} przeszukanych); pokazano ${from}-${to}` +
        (meta.sortLabel ? `, kolejność: ${meta.sortLabel}` : "") +
        ":";
    const more =
        meta.nextOffset != null
            ? `\n\n[Więcej wyników: ${totalMatches - to}. Następna strona: offset=${meta.nextOffset}]`
            : "";
    return `${head}\n\n${lines}${more}`;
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
        url: sejmProcessUrl(term, process.number),
        print_number: process.number,
        term,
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

URL sejm.gov.pl: ${sejmProcessUrl(term, process.number)}`;
}
