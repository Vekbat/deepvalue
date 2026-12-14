// Offline, read-only verification. A missing raw filing is an error here.
import { verifyAllCachedFilings } from "../../tests/fixtures/filingEvidence";

const { documents, excerpts, spans } = verifyAllCachedFilings();
console.log(`Verified ${spans} normalized spans in ${excerpts} excerpt groups against ${documents} complete cached SEC documents.`);
