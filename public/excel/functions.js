// The task pane and Excel formulas share one in-memory, per-workbook runtime.
// Only function arguments go to the local API. Never send workbook contents.
(() => {
  const api = "/api/terminal";
  const requests = {
    GET: (ticker, metric, period, snapshot) => ({ ticker, metric, period, snapshot: snapshot ?? "LATEST" }),
    TABLE: (group, table, snapshot) => ({ group, table, snapshot: snapshot ?? "LATEST" }),
    HISTORY: (ticker, metric, start, end, snapshot) => ({ ticker, metric, start, end, snapshot: snapshot ?? "LATEST" }),
  };

  function validValue(request, value) {
    if ("period" in request) return Number.isFinite(value);
    return Array.isArray(value) && value.length > 0 && value.every(row =>
      Array.isArray(row) && row.length > 0 && row.length === value[0].length &&
      row.every(v => v === null || typeof v === "string" || Number.isFinite(v)));
  }

  // Optional in-memory USD tape. A local version is independent of the
  // financial snapshot. No workbook or CSV contents are sent to the API.
  let tape;
  const iso = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  async function loadHistory(text) {
    const [header,...lines] = text.trim().split(/\r?\n/);
    if (header.toLowerCase() !== "date,ticker,close,adjusted,volume" || !lines.length || lines.length > 100000)
      throw Error("Use date,ticker,close,adjusted,volume with up to 100,000 observations.");
    const seen = new Set();
    const positive = v => /^\d+(?:\.\d+)?$/.test(v) && +v > 0 && Number.isFinite(+v);
    const records = lines.map((s,i) => {
      const fields = s.split(",").map(v => v.trim());
      const [date,raw,close,adjusted,volume] = fields;
      const symbol = raw?.toUpperCase();
      if (fields.length !== 5 || !iso(date) || !/^[A-Z][A-Z0-9.-]{0,11}$/.test(symbol)
        || (close && !positive(close)) || !positive(adjusted) || (volume && (!/^\d+$/.test(volume) || !Number.isSafeInteger(+volume)))
        || seen.has(symbol+date)) throw Error("Invalid or duplicate observation on line "+(i+2));
      seen.add(symbol+date);
      return {date,symbol,adjusted:+adjusted,close:close?+close:null};
    }).sort((a,b)=>a.date.localeCompare(b.date));
    const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
    const key = "csv-"+Array.from(new Uint8Array(bytes).slice(0,10),n=>n.toString(16).padStart(2,"0")).join("");
    tape = {records,key};
    shared.clear();
    return key;
  }
  function localHistory(q) {
    if (!tape || !["LATEST",tape.key].includes(q.snapshot)) return {error:"Price import unavailable or different. Load the matching CSV."};
    if (!["PRICE","ADJUSTED_PRICE"].includes(q.metric) || !iso(q.start) || !iso(q.end) || q.end<q.start) return {error:"Invalid metric or range."};
    const adjusted = q.metric==="ADJUSTED_PRICE";
    const rows = tape.records.filter(r=>r.symbol===q.ticker.toUpperCase() && r.date>=q.start && r.date<=q.end);
    if(!rows.length || !rows.some(r=>adjusted || r.close!=null)) return {error:"No prices in range for this field."};
    const basis = adjusted?"Adjusted USD":"Close USD";
    return {key:tape.key,local:true,unit:"USD/share",period:rows[0].date+" to "+rows.at(-1).date,source:"Private CSV · "+q.ticker+" · "+basis,value:[["Date",basis],...rows.map(r=>[r.date,adjusted?r.adjusted:r.close])]};
  }

  function client() {
    const cache = new Map();
    const queue = [];
    let generation = 0;
    // One workbook generation uses one saved key, including across split
    // batches and cache expiry. Loading a CSV only invalidates pending lookups.
    let savedKey;
    const accepts = key => !savedKey || savedKey === key;
    // Reserve the verified key before writing a formula. Excel may invoke it
    // asynchronously, after the service has advanced to another snapshot.
    function pin(key) {
      if (!accepts(key)) return false;
      savedKey = key;
      return true;
    }
    const clear = (nextKey = savedKey) => {
      generation++;
      cache.clear();
      savedKey = nextKey;
    };

    async function send(batch) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(api, {
          method: "POST", cache: "no-store", credentials: "omit",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requests: batch.map(item => item.request) }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Metrics request failed (" + response.status + ").");
        const { key, results } = await response.json();
        if (typeof key !== "string" || !key || !Array.isArray(results) || results.length !== batch.length) throw new Error("Invalid response.");
        batch.forEach(({ request, resolve, epoch }, i) => {
          const row = results[i];
          if (generation !== epoch) resolve({ error: "Refresh in progress. Recalculate." });
          else if (!accepts(key)) resolve({ changed: true, error: "Saved snapshot changed. Preview and refresh in the DeepValue pane." });
          else if (row?.error) resolve({ error: String(row.error) });
          else if ((request.snapshot !== "LATEST" && request.snapshot !== key) ||
            (row?.snapshot !== undefined && row.snapshot !== key)) resolve({ error: "Snapshot mismatch." });
          else if (!row?.source || !row.unit || !row.period || !validValue(request, row.value)) resolve({ error: "Invalid or unsourced result." });
          else {
            savedKey = key;
            resolve({ ...row, key });
          }
        });
      } catch (err) {
        for (const { resolve } of batch) resolve({ error: err.message || "Metrics unavailable." });
      } finally {
        clearTimeout(timeout);
      }
    }

    function flush() {
      while (queue.length) void send(queue.splice(0, 100));
    }

    function lookup(request) {
      const privateKey = request.snapshot?.startsWith("csv-");
      if ("start" in request && (tape || privateKey)) return Promise.resolve(localHistory(request));
      if (privateKey) return Promise.resolve({ error: "A CSV key only applies to imported history." });
      const id = JSON.stringify(request);
      const hit = cache.get(id);
      if (hit && hit.expires > Date.now()) return hit.promise;
      const promise = new Promise(resolve => {
        if (!queue.length) setTimeout(flush, 10);
        queue.push({ request, resolve, epoch: generation });
      });
      if (cache.size >= 2000) cache.delete(cache.keys().next().value);
      cache.set(id, { promise, expires: Date.now() + 60000 });
      promise.then(result => {
        if (result.error && cache.get(id)?.promise === promise) cache.delete(id);
      });
      return promise;
    }
    return { lookup, clear, accepts, pin };
  }

  // Only preview direct literal formulas. Excel itself resolves references and
  // nested expressions on refresh. Do not parse or upload other cell values.
  function literal(formula) {
    const match = /^=(?:_xldudf\.)?DV\.(GET|HISTORY|TABLE)\(\s*("[\w .-]+"(?:\s*,\s*"[\w .-]+")*)\s*\)$/i.exec(formula);
    if (!match) return null;
    const kind = match[1].toUpperCase();
    const args = JSON.parse("[" + match[2] + "]");
    const fn = requests[kind];
    if (args.length < fn.length - 1 || args.length > fn.length) return null;
    return fn(...args);
  }

  const shared = client();
  globalThis.DeepValue = { api, client, literal, shared, loadHistory, historyKey:()=>tape?.key };
  const host = globalThis.CustomFunctions;
  if (!host) return;
  const missing = message => new host.Error(host.ErrorCode.notAvailable, message);
  for (const [id, build] of Object.entries(requests)) {
    host.associate(id, async (...args) => {
      const row = await shared.lookup(build(...args));
      if (row.error) return missing(row.error);
      if (id === "GET") return row.value;
      return row.value.map(values => values.map(v => v ?? missing("No observation.")));
    });
  }
})();
