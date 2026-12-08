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
 * trade at very different multiples: a hospital operator is not a device maker,
 * and a newspaper is not a phone company. From the SEC industry code.
 */
export function industryGroupForSic(sic: string | null | undefined): string {
  const code = Number(sic);
  const sector = sectorForSic(sic);
  if (!sic || !Number.isFinite(code)) return sector;
  switch (sector) {
    case "Healthcare":
      if (within(code, 2830, 2836)) return "Pharmaceuticals and biotech";
      if (within(code, 3840, 3851)) return "Medical devices";
      if (within(code, 8060, 8069)) return "Hospitals";
      if (within(code, 8050, 8059) || code === 8082) return "Home health and care facilities";
      if (code === 6324) return "Managed care";
      if (code === 5047 || code === 5122) return "Healthcare distribution";
      if (within(code, 8731, 8734)) return "Life science services";
      return "Healthcare services";
    case "Software and technology":
      return within(code, 7370, 7379) ? "Software" : "Hardware and semiconductors";
    case "Media and telecom":
      return within(code, 4810, 4829) || within(code, 4890, 4899) ? "Telecom" : "Media";
    case "Consumer":
      if (within(code, 5812, 5813)) return "Restaurants";
      if (within(code, 2000, 2099)) return "Food and beverage";
      if (within(code, 2300, 2399) || within(code, 3140, 3199)) return "Apparel and footwear";
      if (within(code, 5200, 5999)) return "Retail";
      if (within(code, 7000, 7299) || within(code, 7900, 7999)) return "Leisure and hotels";
      return "Consumer products";
    case "Industrials and transport":
      if (within(code, 3720, 3729) || within(code, 3760, 3769) || code === 3812) return "Aerospace and defense";
      if (within(code, 4000, 4799)) return "Transport";
      if (within(code, 4950, 4959)) return "Waste and environmental";
      if (within(code, 7300, 7369) || within(code, 7380, 7399) || within(code, 8700, 8799)) return "Business services";
      return "Industrial products";
    case "Materials and energy":
      if (within(code, 4900, 4999)) return "Utilities";
      if (within(code, 1300, 1399) || within(code, 2900, 2999)) return "Oil and gas";
      if (within(code, 1000, 1099) || within(code, 3300, 3399)) return "Metals and mining";
      if (within(code, 2600, 2699)) return "Paper and packaging";
      if (within(code, 2800, 2829) || within(code, 2850, 2899)) return "Chemicals";
      return "Materials";
    default:
      return sector;
  }
}

const HEALTHCARE_SERVICES = new Set(["Hospitals", "Home health and care facilities", "Managed care", "Healthcare distribution", "Healthcare services", "Life science services"]);

/** The wider family an industry group belongs to: hospitals and home health are both healthcare services. */
export function industryFamilyForSic(sic: string | null | undefined): string {
  const group = industryGroupForSic(sic);
  return HEALTHCARE_SERVICES.has(group) ? "Healthcare services" : group;
}
