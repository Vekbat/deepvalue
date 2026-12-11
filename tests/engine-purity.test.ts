import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Engines must stay pure: no network, no React, no store access.
 * Everything an engine needs arrives as an argument.
 */

const ENGINES_DIR = fileURLToPath(new URL("../src/engines", import.meta.url));

const FORBIDDEN_PACKAGES = [
  "react",
  "react-dom",
  "next",
  "zustand",
  "recharts",
  "axios",
  "node:http",
  "node:https",
  "node:net",
  "http",
  "https",
  "net",
];

const FORBIDDEN_ALIASES = ["@/store", "@/components", "@/app", "@/data", "@/ai"];

const IMPORT_PATTERN =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

const NETWORK_CALL_PATTERN = /\b(fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/g;

function matchesPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

function findViolations(source: string, filePath: string): string[] {
  const violations: string[] = [];

  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (!specifier) continue;

    if (FORBIDDEN_PACKAGES.some((name) => matchesPackage(specifier, name))) {
      violations.push(`imports "${specifier}"`);
    } else if (matchesPackage(specifier, "@/data/sector") && /^import\s+type\s/.test(match[0])) {
      // An engine may read a kind's line types (types only, erased at build): src/data/sector is pure declarations.
    } else if (FORBIDDEN_ALIASES.some((alias) => matchesPackage(specifier, alias))) {
      violations.push(`imports "${specifier}"`);
    } else if (specifier.startsWith(".")) {
      const target = resolve(dirname(filePath), specifier);
      if (target !== ENGINES_DIR && !target.startsWith(ENGINES_DIR + sep)) {
        violations.push(`imports "${specifier}", which leaves src/engines`);
      }
    }
  }

  for (const match of source.matchAll(NETWORK_CALL_PATTERN)) {
    violations.push(`calls ${match[1]}()`);
  }

  return violations;
}

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("engine purity check", () => {
  const file = join(ENGINES_DIR, "dcf", "example.ts");

  it("flags React, store, data-layer and network access", () => {
    expect(findViolations(`import { useMemo } from "react";`, file)).toHaveLength(1);
    expect(findViolations(`import type { Metadata } from "next/types";`, file)).toHaveLength(1);
    expect(findViolations(`import { useStore } from "@/store/dcf";`, file)).toHaveLength(1);
    expect(findViolations(`import { edgar } from "@/data/providers/edgar";`, file)).toHaveLength(1);
    expect(findViolations(`import { sectorOf } from "@/data/sector";`, file)).toHaveLength(1);
    expect(findViolations(`import type { BankLines } from "@/data/sector/bank";`, file)).toEqual([]);
    expect(findViolations(`const res = await fetch(url);`, file)).toHaveLength(1);
    expect(findViolations(`const mod = await import("zustand");`, file)).toHaveLength(1);
  });

  it("flags relative imports that leave src/engines", () => {
    expect(findViolations(`import { x } from "../../store";`, file)).toHaveLength(1);
    expect(
      findViolations(`import {\n  a,\n  b,\n} from "../../components/Thing";`, file),
    ).toHaveLength(1);
  });

  it("accepts imports that stay inside src/engines", () => {
    expect(findViolations(`import { irr } from "../shared/financialMath";`, file)).toEqual([]);
    expect(findViolations(`import type { DCFOutput } from "./types";`, file)).toEqual([]);
    expect(findViolations(`import { npv } from "@/engines/shared/financialMath";`, file)).toEqual([]);
  });
});

describe("src/engines", () => {
  it("contains no file that reaches React, the store, the data layer or the network", () => {
    const problems = listSourceFiles(ENGINES_DIR).flatMap((path) =>
      findViolations(readFileSync(path, "utf8"), path).map(
        (violation) => `${relative(ENGINES_DIR, path)} ${violation}`,
      ),
    );
    expect(problems).toEqual([]);
  });
});
