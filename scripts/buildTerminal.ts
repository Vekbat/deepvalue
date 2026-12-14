import { marketManifest } from "./refresh/manifest";
import { mkdir, writeFile } from "node:fs/promises";
import { buildSnapshot } from "../src/terminal/data";

async function generate() {
  const screen = await buildSnapshot();
  const { manifest, dependencies } = marketManifest(screen);
  await mkdir(".generated", { recursive: true });
  await writeFile(".generated/terminal.json", JSON.stringify(screen));
  await writeFile(".generated/market.json", JSON.stringify(manifest));
  await writeFile(".generated/dependencies.json", JSON.stringify(dependencies));
  console.log("Market snapshot", manifest.id);
  console.log("Packaged Terminal snapshot", screen.key, screen.rows.length, "companies");
}

void generate();
