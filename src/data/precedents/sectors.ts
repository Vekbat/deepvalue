// Broad sectors for grouping precedent deals, from the SEC industry code.

export const SECTORS = [
  "Software and technology",
  "Healthcare",
  "Consumer",
  "Industrials and transport",
  "Materials and energy",
  "Media and telecom",
  "Other",
] as const;

export type Sector = (typeof SECTORS)[number];

const within = (code: number, from: number, to: number): boolean => code >= from && code <= to;

/** The broad sector an SEC industry (SIC) code falls in. */
export function sectorForSic(sic: string | null | undefined): Sector {
  const code = Number(sic);
  if (!sic || !Number.isFinite(code)) return "Other";
  // Household appliances and waste services sit inside ranges that mostly mean something else.
  if (within(code, 3630, 3639)) return "Consumer";
  if (within(code, 4950, 4959)) return "Industrials and transport";
  if (within(code, 3570, 3579) || within(code, 3600, 3699) || within(code, 3820, 3829) || within(code, 7370, 7379)) return "Software and technology";
  if (within(code, 2830, 2836) || within(code, 3840, 3851) || within(code, 5047, 5047) || within(code, 5122, 5122) || within(code, 8000, 8099) || within(code, 8731, 8734) || code === 6324) return "Healthcare";
  if (within(code, 4800, 4899) || within(code, 2700, 2799) || within(code, 7800, 7849)) return "Media and telecom";
  if (within(code, 1000, 1499) || within(code, 2600, 2699) || within(code, 2800, 2829) || within(code, 2850, 2899) || within(code, 2900, 2999) || within(code, 3300, 3399) || within(code, 4900, 4999)) return "Materials and energy";
  if (within(code, 2000, 2399) || within(code, 2840, 2844) || within(code, 3140, 3199) || within(code, 3630, 3639) || within(code, 3900, 3999) || within(code, 5200, 5999) || within(code, 7000, 7299) || within(code, 7900, 7999)) return "Consumer";
  if (within(code, 1500, 1799) || within(code, 2400, 2599) || within(code, 3000, 3299) || within(code, 3400, 3569) || within(code, 3580, 3599) || within(code, 3700, 3819) || within(code, 3830, 3839) || within(code, 4000, 4799) || within(code, 5000, 5199) || within(code, 7300, 7369) || within(code, 7380, 7399) || within(code, 8700, 8799)) return "Industrials and transport";
  return "Other";
}

/**
 * A narrower group inside a sector, where one sector holds businesses that
 * trade at very different multiples: a hospital operator is not a device maker.
 * Elsewhere the group is the sector.
 */
export function industryGroupForSic(sic: string | null | undefined): string {
  const code = Number(sic);
  const sector = sectorForSic(sic);
  if (!sic || !Number.isFinite(code)) return sector;
  if (within(code, 2830, 2836)) return "Pharmaceuticals and biotech";
  if (within(code, 3840, 3851)) return "Medical devices";
  if (sector === "Healthcare") return "Healthcare services";
  if (within(code, 7370, 7379)) return "Software";
  if (sector === "Software and technology") return "Hardware and semiconductors";
  return sector;
}
