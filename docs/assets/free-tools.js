/* Trader Cockpit free browser-only trader tools.
 * Runs 100% locally in your browser. Nothing is uploaded to any server.
 */
(function () {
  'use strict';

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function setRows(container, rows) {
    while (container.firstChild) container.removeChild(container.firstChild);
    const dl = document.createElement('dl');
    dl.className = 'tool-results-grid';
    rows.forEach(function (pair) {
      const wrap = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = pair[0];
      const dd = document.createElement('dd');
      dd.textContent = pair[1];
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      dl.appendChild(wrap);
    });
    container.appendChild(dl);
  }

  function initPropCalc() {
    const form = document.querySelector('[data-tool="prop-mc"]');
    const out = document.querySelector('[data-tool-output="prop-mc"]');
    if (!form || !out) return;

    function run(ev) {
      if (ev) ev.preventDefault();
      const winRate = Math.min(99, Math.max(1, Number(form.querySelector('#pm-winrate').value) || 50)) / 100;
      const avgWin = Math.max(1, Number(form.querySelector('#pm-avgwin').value) || 250);
      const avgLoss = Math.max(1, Number(form.querySelector('#pm-avgloss').value) || 150);
      const tpd = Math.min(50, Math.max(1, Math.round(Number(form.querySelector('#pm-tpd').value) || 3)));
      const target = Math.max(100, Number(form.querySelector('#pm-target').value) || 3000);
      const maxDd = Math.max(100, Number(form.querySelector('#pm-dd').value) || 2000);
      const dailyLoss = Math.max(0, Number(form.querySelector('#pm-daily').value) || 0);
      const maxDays = Math.min(250, Math.max(5, Math.round(Number(form.querySelector('#pm-days').value) || 60)));

      const sims = 2000;
      const rng = mulberry32(42);
      let passed = 0;
      let busted = 0;
      const daysList = [];
      const dds = [];

      for (let s = 0; s < sims; s++) {
        let eq = 0;
        let peak = 0;
        let worstDd = 0;
        let state = 'timeout';
        for (let d = 1; d <= maxDays; d++) {
          let dayPnl = 0;
          for (let t = 0; t < tpd; t++) {
            const pl = rng() < winRate ? avgWin : -avgLoss;
            eq += pl;
            dayPnl += pl;
            if (dailyLoss > 0 && -dayPnl >= dailyLoss) { state = 'bust'; break; }
            if (peak - eq >= maxDd) { state = 'bust'; break; }
            if (eq >= target) { state = 'pass'; break; }
          }
          if (eq > peak) peak = eq;
          if (peak - eq > worstDd) worstDd = peak - eq;
          if (state === 'pass') { passed++; daysList.push(d); break; }
          if (state === 'bust') { busted++; break; }
        }
        dds.push(worstDd);
      }

      dds.sort(function (a, b) { return a - b; });
      daysList.sort(function (a, b) { return a - b; });
      const exp = winRate * avgWin - (1 - winRate) * avgLoss;
      const passPct = ((passed / sims) * 100).toFixed(1) + '%';
      const bustPct = ((busted / sims) * 100).toFixed(1) + '%';
      const timeoutPct = (((sims - passed - busted) / sims) * 100).toFixed(1) + '%';
      const medDays = daysList.length ? String(daysList[Math.floor(daysList.length / 2)]) + ' days' : '—';
      const p95Dd = '$' + dds[Math.min(dds.length - 1, Math.floor(dds.length * 0.95))].toFixed(0);

      setRows(out, [
        ['Pass probability (2,000 runs)', passPct],
        ['Fail / drawdown bust rate', bustPct],
        ['Unfinished at day limit', timeoutPct],
        ['Median days to pass', medDays],
        ['95th-percentile drawdown', p95Dd],
        ['Expectancy per trade', (exp >= 0 ? '+$' : '-$') + Math.abs(exp).toFixed(2)],
      ]);
    }

    form.addEventListener('submit', run);
    run();
  }

  function initIntegrityAuditor() {
    const form = document.querySelector('[data-tool="integrity"]');
    const out = document.querySelector('[data-tool-output="integrity"]');
    if (!form || !out) return;

    function run(ev) {
      if (ev) ev.preventDefault();
      const raw = (form.querySelector('#ia-csv').value || '').trim();
      const lines = raw.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
      if (lines.length < 2) {
        setRows(out, [['Status', 'Paste at least a header row and 1 trade row.']]);
        return;
      }
      const delim = lines[0].includes('\t') ? '\t' : (lines[0].includes(';') ? ';' : ',');
      const headers = lines[0].split(delim).map(function (h) { return h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''); });
      const plIdx = headers.findIndex(function (h) { return h === 'pl' || h === 'pnl' || h === 'profit' || h === 'netprofit' || h === 'realizedpnl'; });
      const costIdx = headers.findIndex(function (h) { return h.includes('comm') || h.includes('slip') || h.includes('fee'); });
      const openIdx = headers.findIndex(function (h) { return h.includes('open') && h.includes('time'); });
      const closeIdx = headers.findIndex(function (h) { return h.includes('close') && h.includes('time'); });

      if (plIdx < 0) {
        setRows(out, [['Status', 'Could not find a P/L column (expected PL, PnL, or Profit).']]);
        return;
      }
      const pls = [];
      let totalCost = 0;
      let reversed = 0;
      let sameBar = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(delim);
        const val = Number(String(cols[plIdx] || '').replace(/[$,\s]/g, ''));
        if (!Number.isFinite(val)) continue;
        pls.push(val);
        if (costIdx >= 0) {
          const c = Math.abs(Number(String(cols[costIdx] || '').replace(/[$,\s]/g, '')));
          if (Number.isFinite(c)) totalCost += c;
        }
        if (openIdx >= 0 && closeIdx >= 0) {
          const ot = Date.parse(cols[openIdx]);
          const ct = Date.parse(cols[closeIdx]);
          if (Number.isFinite(ot) && Number.isFinite(ct)) {
            if (ct < ot) reversed++;
            else if (ct === ot) sameBar++;
          }
        }
      }
      if (!pls.length) {
        setRows(out, [['Status', 'No numeric trade P/L rows found.']]);
        return;
      }
      const net = pls.reduce(function (a, b) { return a + b; }, 0);
      const winners = pls.filter(function (v) { return v > 0; }).sort(function (a, b) { return b - a; });
      const bestPct = net > 0 && winners.length ? (winners[0] / net) * 100 : null;
      const mid = Math.floor(pls.length / 2);
      const firstHalf = pls.slice(0, mid).reduce(function (a, b) { return a + b; }, 0);
      const secondHalf = pls.slice(mid).reduce(function (a, b) { return a + b; }, 0);
      const mean = net / pls.length;
      const variance = pls.length > 1
        ? pls.reduce(function (a, v) { return a + (v - mean) * (v - mean); }, 0) / (pls.length - 1)
        : 0;
      const se = pls.length > 1 ? Math.sqrt(variance / pls.length) : 0;
      const ciLow = mean - 1.96 * se;

      setRows(out, [
        ['Trades analyzed', String(pls.length) + ' (Net: $' + net.toFixed(2) + ')'],
        ['1. Trading costs recorded', costIdx < 0 ? 'Not provided' : (totalCost > 0 ? 'PASS ($' + totalCost.toFixed(2) + ' total)' : 'WATCH (All zero costs)')],
        ['2. Open & close timing', (openIdx < 0 || closeIdx < 0) ? 'Not provided' : (reversed ? 'FAIL (' + reversed + ' reversed)' : (sameBar ? 'WATCH (' + sameBar + ' same-bar)' : 'PASS (Clean order)'))],
        ['3. Best-trade concentration', bestPct === null ? 'Not scored' : (bestPct > 35 ? 'WATCH (' + bestPct.toFixed(1) + '% from 1 trade)' : 'PASS (' + bestPct.toFixed(1) + '% best trade)')],
        ['4. First half vs second half', pls.length < 4 ? 'Needs 4+ trades' : ((firstHalf > 0 && secondHalf > 0) ? 'PASS ($' + firstHalf.toFixed(0) + ' / $' + secondHalf.toFixed(0) + ')' : 'WATCH ($' + firstHalf.toFixed(0) + ' / $' + secondHalf.toFixed(0) + ')')],
        ['5. 95% confidence avg trade', pls.length < 2 ? 'Needs 2+ trades' : ((ciLow > 0 ? 'PASS' : 'WATCH') + ' (Avg $' + mean.toFixed(2) + ', low $' + ciLow.toFixed(2) + ')')],
      ]);
    }

    form.addEventListener('submit', run);
    run();
  }

  function initCsvChecker() {
    const form = document.querySelector('[data-tool="csv-check"]');
    const out = document.querySelector('[data-tool-output="csv-check"]');
    if (!form || !out) return;

    function run(ev) {
      if (ev) ev.preventDefault();
      const raw = (form.querySelector('#cc-csv').value || '').trim();
      const lines = raw.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
      if (!lines.length) {
        setRows(out, [['Status', 'Paste 2 to 10 lines from your market data CSV or TXT file.']]);
        return;
      }
      const first = lines[0];
      const delim = first.includes('\t') ? '\t' : (first.includes(';') ? ';' : ',');
      const cells = first.split(delim).map(function (c) { return c.trim().replace(/^"|"$/g, ''); });
      const lower = cells.map(function (c) { return c.toLowerCase(); });

      let dialect = 'Generic UTC CSV';
      let note = 'Import with CSV explicit timestamp offsets or choose your source timezone.';

      if (cells.length === 12 && /^\d{13,16}$/.test(cells[0])) {
        dialect = 'Binance Vision Klines (Headerless)';
        note = 'Supported directly as CSV or multi-month ZIP in Trader Cockpit (UTC open times).';
      } else if (lower.includes('ts_event')) {
        dialect = 'Databento OHLCV / Trades';
        note = 'Supported directly (ISO or nanosecond ts_event, automatic UTC open timestamps).';
      } else if (lower.includes('<date>') && lower.includes('<time>')) {
        dialect = 'MetaTrader 5 History Export';
        note = 'Supported directly (tab-separated <DATE> <TIME> columns).';
      } else if (lower.includes('gmt time') || (lines[1] && /^\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2}/.test(lines[1]))) {
        dialect = 'Dukascopy Historical CSV';
        note = 'Supported directly for both OHLCV bars and Bid/Ask tick prints (UTC).';
      } else if (lower.includes('last') && lower.includes('open') && lower.includes('high')) {
        dialect = 'Sierra Chart Bar Export';
        note = 'Supported directly via the Sierra Chart file format in Data > Files.';
      } else if (delim === ';' && cells.length >= 6 && /^\d{8}\s+\d{6}$/.test(cells[0])) {
        dialect = 'NinjaTrader 8 Historical TXT';
        note = 'Supported directly (headerless semicolon YYYYMMDD HHMMSS format).';
      } else if (cells.length >= 5 && cells.length <= 6 && /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(cells[0])) {
        dialect = 'FirstRateData Headerless TXT/CSV';
        note = 'Supported directly via the FirstRateData format in Data > Files.';
      } else if (lower.includes('up') && lower.includes('down') && lower.includes('date')) {
        dialect = 'TradeStation Tick-Volume Export';
        note = 'Supported directly with optional Up + Down volume and session-close handling.';
      } else if (lower.includes('time') && lower.includes('open') && lower.includes('close')) {
        dialect = 'TradingView / Standard OHLCV CSV';
        note = 'Supported directly. TradingView exports auto-detect symbol and interval from the filename.';
      }

      setRows(out, [
        ['Detected format', dialect],
        ['Delimiter', delim === '\t' ? 'Tab (TSV)' : (delim === ';' ? 'Semicolon (;)' : 'Comma (,)')],
        ['Columns per row', String(cells.length)],
        ['Sample lines read', String(lines.length)],
        ['Trader Cockpit support', note],
      ]);
    }

    form.addEventListener('submit', run);
    run();
  }

  document.addEventListener('DOMContentLoaded', function () {
    initPropCalc();
    initIntegrityAuditor();
    initCsvChecker();
  });
})();
