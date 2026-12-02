import type { Print, Process } from "./api.js";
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
export declare function sejmProcessUrl(term: number, nr: string): string;
export declare function sejmPrintWebUrl(term: number, nr: string): string;
export declare function buildPrintCitation(print: Print): PrintCitation;
export declare function formatPrint(print: Print): string;
export declare function formatPrintsSearchResults(prints: Print[], query: string | undefined, total: number, meta?: {
    totalMatches?: number;
    offset?: number;
    nextOffset?: number | null;
    sortLabel?: string;
    filters?: string;
}): string;
export declare function buildProcessCitation(process: Process, term: number): ProcessCitation;
export declare function formatProcess(process: Process, term: number): string;
//# sourceMappingURL=format.d.ts.map