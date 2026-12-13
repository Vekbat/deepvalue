import { Landing } from "@/components/landing/Landing";
import { screenPriceDate, landingRows } from "@/components/landing/screenData";
import { UNIVERSE_COUNTS } from "@/data/universe/directory";

/**
 * The first page: the search, then every company the app values as one table to filter, sort, chart and compare.
 * Drawn once when the site is built, from the saved snapshots: the figures change only with the data.
 */
export default async function Home() {
  const [rows, priceDate] = await Promise.all([landingRows(), screenPriceDate()]);
  return <Landing rows={rows} priceDate={priceDate} saved={UNIVERSE_COUNTS.saved} />;
}
