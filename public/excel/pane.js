(() => {
  const el = id => document.getElementById(id);
  const { api, literal, shared, client } = globalThis.DeepValue;
  let metrics = [];
  let version;
  let preview;
  let excel;
  let reviewed;
  let generation = 0;

  function controls() {
    el("freeze").disabled = !(excel && preview);
    el("insert").disabled = !(excel && preview && (preview.row.local || shared.accepts(preview.row.key)));
    el("inspect").disabled = !excel;
    el("refresh").disabled = !(excel && reviewed);
  }

  function fields() {
    const query = el("search").value.toLowerCase().trim();
    const previous = el("metric").value || "EV_EBITDA";
    const filtered = metrics.filter(m => (m.id + " " + m.label).toLowerCase().includes(query));
    el("metric").replaceChildren(...filtered.map(m => new Option(m.label, m.id, false, m.id === previous)));
  }

  function build() {
    generation++;
    preview = null;
    controls();
    el("result").textContent = "";
    const kind = el("kind").value;
    const local = kind==="HISTORY" && globalThis.DeepValue.historyKey();
    const pin = local || version;
    if(pin && el("snapshot").options[1]?.value!==pin){
      el("snapshot").options[1]=new Option("Pin "+pin,pin);
      el("snapshot").value="LATEST";
    }
    const metric = metrics.find(m => m.id === el("metric").value);
    el("fields").hidden = kind !== "GET";
    el("issuer").hidden = kind === "TABLE";
    el("industry").hidden = kind !== "TABLE";
    el("dates").hidden = kind !== "HISTORY";
    el("basis").textContent = metric
      ? metric.unit + " · " + metric.periods.join(", ") + "\n" + metric.formula
      : "No matching metric.";
    el("periods").replaceChildren(...(metric?.periods ?? []).map(p => new Option(p, p)));
    const ticker = el("ticker").value.trim().toUpperCase();
    const args = kind === "TABLE" ? [el("group").value.trim(), "Trading_Comps"]
      : kind === "HISTORY" ? [ticker, el("price-field").value, el("start").value, el("end").value]
      : [ticker, metric?.id ?? "", el("period").value.trim().toUpperCase()];
    args.push(el("snapshot").value);
    const formula = "=DV." + kind + "(" + args.map(arg => JSON.stringify(arg)).join(",") + ")";
    const request = literal(formula);
    el("formula").textContent = request ? formula : "Complete all fields using a valid identifier.";
    el("lookup").disabled = !request || !version;
    return { formula, request };
  }

  async function readCatalog() {
    const response = await fetch(api + "?catalog=1", { cache: "no-store", credentials: "omit" });
    const data = await response.json();
    if (!response.ok || typeof data.key !== "string" || !data.key || !data.metrics?.length)
      throw new Error("Could not verify the saved snapshot. Preview again.");
    return data;
  }

  function applyCatalog(data) {
    if (version && version !== data.key) {
      el("changes").replaceChildren();
      el("status").textContent = "Snapshot changed. Preview changes again before recalculating.";
    }
    version = data.key;
    metrics = data.metrics;
    reviewed = null;
    el("version").textContent = "Saved snapshot " + version;
    fields();
    // build replaces the previous pin and invalidates any in-flight preview.
    build();
  }

  async function catalog() {
    try {
      const data = await readCatalog();
      if (!version) applyCatalog(data);
    } catch {
      if (!version) el("version").textContent = "Cannot load the local metric catalog. Check the server and reopen this pane.";
    }
  }

  const describe = row => Array.isArray(row.value) ? row.value.length + " × " + row.value[0].length + " cells" : row.value;
  const source = row => [row.unit, row.period, row.source, row.key].join(" · ");
  el("prices").onchange = async event => {
    const file=event.target.files?.[0];if(!file)return;
    event.target.disabled=true;
    reviewed=null;
    try{
      if(file.size>5000000)throw Error("Choose a CSV under 5 MB.");
      const key=await globalThis.DeepValue.loadHistory(await file.text());
      el("tape").textContent="Local CSV · "+key+" · Preview again before refreshing.";
    }catch(err){el("tape").textContent=err.message+" Previous source unchanged.";}
    finally{event.target.disabled=false;reviewed=null;build();}
  };
  el("build").oninput = event => {
    if (event.target.id === "search") fields();
    if (event.target.id === "metric" || event.target.id === "search") {
      const first = metrics.find(m => m.id === el("metric").value)?.periods[0];
      if (first) el("period").value = first.replace(/yyyy/i, "2025");
    }
    build();
  };
  el("build").onsubmit = async event => {
    event.preventDefault();
    const { formula, request } = build();
    if (!request) return;
    el("result").textContent = "Checking the saved source…";
    const epoch = generation;
    // Preview independently of both the shared workbook generation and any
    // prior builder request. Only insertion or Excel should pin a fresh book.
    const row = await client().lookup(request);
    if (generation !== epoch || el("formula").textContent !== formula) return;
    // A stale explicit pin can return an error without a result key.
    if (!row.local && (row.key ? row.key !== version : request.snapshot === version)) {
      try {
        const data = await readCatalog();
        if (generation !== epoch) return;
        if (row.key && row.key !== data.key) throw Error();
        if (data.key === version) {
          el("result").textContent = row.error;
          return;
        }
        applyCatalog(data);
      } catch {
        if (generation === epoch) el("result").textContent = "Snapshot changed. Check the connection before previewing again.";
        return;
      }
      el("result").textContent = "Snapshot changed. Preview again before inserting.";
      return;
    }
    if (!row.error) preview = { row, formula };
    el("result").textContent = row.error || describe(row) + "\n" + source(row);
    if (preview && !row.local && !shared.accepts(row.key))
      el("result").textContent += "\nPreview changes and recalculate the workbook before inserting.";
    controls();
  };

  // Frozen results go to a separate worksheet. Treat all source strings as
  // literal text, including formula-like strings returned in a spill table.
  const safe = value => typeof value === "string" && /^[\s]*[+@=-]/.test(value) ? "'" + value : value ?? "N/A";
  async function write(freeze) {
    const prepared = preview;
    const { row, formula } = prepared;
    if (!freeze && !row.local) {
      const fresh = await readCatalog();
      if (prepared !== preview) return;
      if (fresh.key !== row.key) {
        applyCatalog(fresh);
        throw new Error("Snapshot changed. Preview again before inserting.");
      }
    }
    return excel.run(async ctx => {
      if (freeze) {
        const sheet = ctx.workbook.worksheets.add();
        const rows = Array.isArray(row.value) ? row.value : [[row.value]];
        sheet.getRange("A1:A3").values = [["DeepValue snapshot " + row.key], ["'" + formula], [safe(source(row))]];
        sheet.getRangeByIndexes(4, 0, rows.length, rows[0].length).values = rows.map(line => line.map(safe));
        sheet.getRangeByIndexes(4, 0, rows.length, rows[0].length).format.autofitColumns();
        sheet.getRange("A1").format.font.bold = true;
        sheet.activate();
      } else {
        const target = ctx.workbook.getSelectedRange();
        target.load("cellCount");
        await ctx.sync();
        if (target.cellCount !== 1) throw new Error("Select one blank cell for insertion.");
        target.load("formulas,valueTypes");
        await ctx.sync();
        if (target.formulas[0][0] !== "" || target.valueTypes[0][0] !== "Empty") throw new Error("Select a blank cell. Existing inputs are preserved.");
        if (prepared !== preview || (row.local ? row.key !== globalThis.DeepValue.historyKey() : row.key !== version))
          throw new Error("Preview changed. Preview again before inserting.");
        if (!row.local && !shared.pin(row.key))
          throw new Error("Preview changes and recalculate the workbook before inserting.");
        target.formulas = [[formula]];
      }
      await ctx.sync();
      el("result").textContent = (freeze ? "Frozen copy created. " : "Formula inserted. ") + source(row);
    });
  }

  // Restrict inspection to the selected scope. The only server payload is a
  // parsed DV request. Other formulas and calculated values stay within Excel.
  async function scan(ctx, scope) {
    const book = ctx.workbook;
    let ranges;
    if (scope === "selected") ranges = [book.getSelectedRange()];
    else {
      const sheets = book.worksheets;
      if (scope === "book") {
        sheets.load("items");
        await ctx.sync();
      }
      ranges = (scope === "book" ? sheets.items : [sheets.getActiveWorksheet()]).map(s => s.getUsedRangeOrNullObject(true));
    }
    ranges.forEach(r => r.load("address,cellCount"));
    await ctx.sync();
    ranges = ranges.filter(r => !r.isNullObject);
    if (ranges.some(r => r.cellCount < 0) || ranges.reduce((sum, r) => sum + r.cellCount, 0) > 100000)
      throw new Error("Select a smaller range. Preview supports up to 100,000 cells.");
    ranges.forEach(r => r.load("formulas,values"));
    await ctx.sync();
    const found = [];
    for (const range of ranges) {
      range.formulas.forEach((line, i) => line.forEach((formula, j) => {
        if (typeof formula !== "string" || !/^=.*\bDV\.(GET|TABLE|HISTORY)\(/i.test(formula)) return;
        const cell = range.getCell(i, j);
        cell.load("address");
        found.push({ cell, formula, before: range.values[i][j] });
      }));
    }
    if (found.length > 500) throw new Error("Select at most 500 DeepValue formulas for review.");
    await ctx.sync();
    return found;
  }

  const fingerprint = entries => JSON.stringify(entries.map(({ cell, formula, before }) => [cell.address, formula, before]));
  function inspect() {
    const scope = el("scope").value;
    reviewed = null;
    el("changes").replaceChildren();
    el("status").textContent = "Inspecting formulas…";
    return excel.run(async ctx => {
      const entries = await scan(ctx, scope);
      const lookup = client();
      const rows = await Promise.all(entries.map(({ formula }) => {
        const request = literal(formula);
        return request ? lookup.lookup(request) : null;
      }));
      const versions = new Set(rows.filter(row => row?.key && !row.local).map(row => row.key));
      if (rows.some((row, i) => row && !row.local && !row.key && /\bDV\.(GET|TABLE)\(/i.test(entries[i].formula)))
        throw new Error("A saved value could not be verified. Preview again before recalculating.");
      // Excel resolves cell references itself. A scope made entirely of these
      // formulas still needs a reviewed saved key before recalculation.
      if (!versions.size && rows.some((row, i) => !row && /\bDV\.(GET|TABLE)\(/i.test(entries[i].formula)))
        versions.add((await readCatalog()).key);
      // Only an explicit full-book review can establish that a previous
      // generation has no saved formulas left (e.g. after they were deleted).
      const reset = scope === "book" && !versions.size && !shared.accepts(version);
      if (reset) versions.add((await readCatalog()).key);
      if (el("scope").value !== scope) return;
      if (versions.size > 1 || rows.some(row => row?.changed)) throw new Error("Data changed while previewing. Preview again.");
      entries.forEach(({ cell, before }, i) => {
        const line = document.createElement("p");
        const row = rows[i];
        line.textContent = cell.address + " · " + before + " → " +
          (!row ? "Excel resolves this expression." : row.error || describe(row) + "\n" + source(row));
        el("changes").append(line);
      });
      const [key] = versions;
      el("status").textContent = entries.length + " DeepValue formulas. " + (reset
        ? "Recalculate to use saved snapshot " + key + "."
        : "Recalculation preserves formulas and inputs.");
      if (entries.length || reset) reviewed = { scope, tape: globalThis.DeepValue.historyKey(), signature: fingerprint(entries), key };
    });
  }

  function refresh() {
    const current = reviewed;
    reviewed = null;
    return excel.run(async ctx => {
      const entries = await scan(ctx, current.scope);
      if (globalThis.DeepValue.historyKey()!==current.tape || current.scope !== el("scope").value || fingerprint(entries) !== current.signature)
        throw new Error("Selection or formulas changed. Preview again.");
      const fresh = current.key ? await readCatalog() : null;
      if (fresh && fresh.key !== current.key)
        throw new Error("Snapshot changed. Preview again.");
      if (fresh && (fresh.key !== version || !shared.accepts(fresh.key) || (preview && !preview.row.local && preview.row.key !== fresh.key))) {
        applyCatalog(fresh);
        el("result").textContent = "Snapshot changed. Preview again before inserting.";
      }
      shared.clear(current.key);
      entries.forEach(({ cell }) => cell.calculate());
      await ctx.sync();
      el("status").textContent = entries.length
        ? "Recalculation requested for " + entries.length + " formulas. Check the worksheet for results."
        : "Saved snapshot updated. Preview before inserting.";
      el("changes").replaceChildren();
    });
  }

  el("scope").onchange = () => {
    reviewed = null;
    el("status").textContent = "Preview the new scope before refreshing.";
    el("changes").replaceChildren();
    controls();
  };
  for (const [name, action] of Object.entries({ insert: () => write(false), freeze: () => write(true), inspect, refresh })) {
    el(name).onclick = async () => {
      const field = name === "insert" || name === "freeze" ? "result" : "status";
      try {
        el(name).disabled = true;
        await action();
      } catch (err) {
        el(field).textContent = err.message || "Excel could not complete the action.";
      } finally {
        controls();
      }
    };
  }
  build();
  void catalog();
  globalThis.Office?.onReady(info => {
    if (info.host === "Excel") {
      excel = globalThis.Excel;
      el("status").textContent = "Review selected sources and changes before recalculating.";
      controls();
    }
  });
})();
