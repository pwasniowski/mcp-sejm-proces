export declare const PUBLIC_API_URL = "https://api.sejm.gov.pl";
export declare class NotFoundError extends Error {
}
export declare class UpstreamError extends Error {
}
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
export declare function fetchPrintsList(term: number): Promise<Print[]>;
/** Publiczny URL zalacznika druku (PDF/DOCX) w API Sejmu. */
export declare function printAttachmentUrl(term: number, nr: string, fileName: string): string;
export declare function fetchPrint(term: number, nr: string): Promise<Print>;
export declare function fetchProcess(term: number, nr: string): Promise<Process>;
//# sourceMappingURL=api.d.ts.map