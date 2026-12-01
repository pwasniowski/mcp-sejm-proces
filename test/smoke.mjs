/**
 * Smoke test dla mcp-sejm-proces - test na ZYWYM api.sejm.gov.pl.
 *
 * Sprawdza:
 *   1. tools/list -> 3 tooly
 *   2. search_prints("wicemarszałków", term10) -> realne trafienia (druki 1,2)
 *   3. get_print(term10, "1") -> realne metadane
 *   4. get_process(term9, "383") -> PRZYJETY, z ELI DU/2020/1175
 *   5. get_process(term10, "400") -> not_found (druk istnieje, ale bez procesu -
 *      potwierdzone empirycznie 2026-08-05, to NIE jest blad serwera)
 *   6. get_print z lokalnie niepoprawnym numerem -> blad lokalny, bez sieci
 *
 * Usage: node test/smoke.mjs
 */

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, "../dist/index.js");

let idCounter = 1;
function makeRequest(method, params) {
    return JSON.stringify({ jsonrpc: "2.0", id: idCounter++, method, params });
}

async function runSmoke() {
    console.log("--- mcp-sejm-proces smoke test ---\n");
    console.log(`Server binary: ${SERVER}\n`);

    const child = spawn("node", [SERVER], { stdio: ["pipe", "pipe", "pipe"] });
    child.stderr.on("data", (d) => process.stderr.write(`[server stderr] ${d}`));

    const rl = createInterface({ input: child.stdout });
    const pending = new Map();
    rl.on("line", (line) => {
        if (!line.trim()) return;
        try {
            const msg = JSON.parse(line);
            if (msg.id !== undefined && pending.has(msg.id)) {
                const { resolve, reject } = pending.get(msg.id);
                pending.delete(msg.id);
                if (msg.error) reject(new Error(`RPC error ${msg.error.code}: ${msg.error.message}`));
                else resolve(msg.result);
            }
        } catch {
            // linie diagnostyczne, ignoruj
        }
    });

    function send(method, params) {
        return new Promise((resolvePromise, reject) => {
            const req = makeRequest(method, params);
            const id = JSON.parse(req).id;
            pending.set(id, { resolve: resolvePromise, reject });
            child.stdin.write(req + "\n");
        });
    }

    let failures = 0;
    function assertTrue(cond, label) {
        if (cond) {
            console.log(`  PASS: ${label}`);
        } else {
            console.log(`  FAIL: ${label}`);
            failures++;
        }
    }

    await send("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "smoke", version: "0" },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

    console.log("TEST 1: tools/list");
    const list = await send("tools/list", {});
    const names = list.tools.map((t) => t.name).sort();
    console.log(`  tools: ${names.join(", ")}`);
    assertTrue(names.length === 3, "3 tooly zarejestrowane");
    assertTrue(names.includes("search_prints") && names.includes("get_process"), "search_prints i get_process obecne");

    console.log('\nTEST 2: search_prints("wicemarszałków", term=10) - realne trafienia');
    const search = await send("tools/call", {
        name: "search_prints",
        arguments: { title: "wicemarszałków", term: 10, limit: 5 },
    });
    const searchText = search.content?.[0]?.text ?? "";
    console.log("  " + searchText.split("\n").slice(0, 4).join("\n  "));
    assertTrue(!search.isError, "brak isError");
    assertTrue(/Znaleziono/i.test(searchText), "znaleziono jakies wyniki");
    assertTrue((search.structuredContent?.citations?.length ?? 0) > 0, "citations niepuste");

    console.log('\nTEST 2b: search_prints bez title - najnowsze druki najpierw (1.1.0)');
    const newest = await send("tools/call", { name: "search_prints", arguments: { limit: 5 } });
    const nc = newest.structuredContent?.citations ?? [];
    console.log("  " + nc.map((c) => `${c.print_number} ${c.document_date}`).join(" | "));
    assertTrue(!newest.isError && nc.length === 5, "5 wynikow bez title");
    assertTrue(nc.every((c, i) => i === 0 || (nc[i - 1].document_date ?? "") >= (c.document_date ?? "")), "daty malejaco");
    assertTrue(Number.parseInt(nc[0]?.print_number ?? "0", 10) > 3000, "pierwszy druk to swiezy numer (>3000), nie '1'");
    assertTrue(newest.structuredContent?.pagination?.next_offset === 5, "next_offset = 5");

    console.log('\nTEST 3: get_print(term=10, nr="1") - realne metadane');
    const print = await send("tools/call", { name: "get_print", arguments: { nr: "1", term: 10 } });
    const printText = print.content?.[0]?.text ?? "";
    console.log("  " + printText.split("\n").slice(0, 3).join("\n  "));
    assertTrue(!print.isError, "brak isError");
    assertTrue(/wicemarsza/i.test(printText), "tytul zawiera 'wicemarszałk'");

    console.log('\nTEST 4: get_process(term=9, nr="383") - PRZYJETY, z ELI DU/2020/1175');
    const process383 = await send("tools/call", { name: "get_process", arguments: { nr: "383", term: 9 } });
    const process383Text = process383.content?.[0]?.text ?? "";
    console.log("  " + process383Text.split("\n").slice(0, 4).join("\n  "));
    assertTrue(!process383.isError, "brak isError");
    assertTrue(/PRZYJĘTY/.test(process383Text), "status PRZYJĘTY");
    assertTrue(/DU\/2020\/1175/.test(process383Text), "ELI DU/2020/1175 obecne");

    console.log('\nTEST 5: get_process(term=10, nr="400") - sprawozdanie bez wlasnego procesu -> proces z processPrint (382)');
    const process400 = await send("tools/call", { name: "get_process", arguments: { nr: "400", term: 10 } });
    const process400Text = process400.content?.[0]?.text ?? "";
    console.log("  " + process400Text.split("\n").slice(0, 3).join("\n  "));
    assertTrue(!process400.isError, "brak isError");
    assertTrue(process400.structuredContent?.resolved_via_process_print === "382", "przejscie do procesu 382");

    console.log('\nTEST 5b: get_process(term=10, nr="1153-A") - druk bez zadnego procesu (not_found, NIE blad serwera)');
    const noProc = await send("tools/call", { name: "get_process", arguments: { nr: "1153-A", term: 10 } });
    const noProcText = noProc.content?.[0]?.text ?? "";
    console.log("  " + noProcText);
    assertTrue(noProc.isError === true, "isError=true");
    assertTrue(noProcText.startsWith("[not_found]"), "kod bledu not_found");

    console.log("\nTEST 6: get_print z lokalnie niepoprawnym numerem druku (bez liter/cyfr) - blad LOKALNY");
    const badNr = await send("tools/call", { name: "get_print", arguments: { nr: "!!!", term: 10 } });
    const badNrText = badNr.content?.[0]?.text ?? "";
    console.log("  " + badNrText);
    assertTrue(badNr.isError === true, "isError=true");
    assertTrue(badNrText.startsWith("[invalid_print_number]"), "kod bledu invalid_print_number (lokalny)");

    console.log(`\n--- Podsumowanie: ${failures === 0 ? "wszystkie testy przeszly" : failures + " niepowodzen"} ---`);
    child.kill();
    process.exit(failures === 0 ? 0 : 1);
}

runSmoke().catch((err) => {
    console.error("Smoke test error:", err);
    process.exit(1);
});
