import { mkdir, writeFile } from "node:fs/promises";
import { buildSnapshot } from "../src/terminal/data";

async function generate() {
  const screen = await buildSnapshot();
  await mkdir(".generated", { recursive: true });
  await writeFile(".generated/terminal.json", JSON.stringify(screen));
  console.log("Packaged Terminal snapshot", screen.key, screen.rows.length, "companies");
}

void generate();
