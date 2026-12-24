/* Pure helpers for the v7.9.12 smart-rotation, signal filters and near-confirmation workflow. */
(function attachTradingSessionCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NobitexTradingSessionCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createTradingSessionCore() {
  'use strict';

  function score(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  function symbolOf(item) {
    return String(item?.coin?.nobitexSymbol || item?.coin?.symbol || '').trim().toUpperCase();
  }
  function rank(a, b) {
    return score(b.focus) - score(a.focus) ||
      score(b.op.rankingScore ?? b.op.priority ?? b.op.opportunityScore) -
      score(a.op.rankingScore ?? a.op.priority ?? a.op.opportunityScore) ||
      score(b.op.tradeabilityScore) - score(a.op.tradeabilityScore) ||
      score(b.op.opportunityScore) - score(a.op.opportunityScore) ||
      symbolOf(a).localeCompare(symbolOf(b));
  }
  function sessionSymbols(session) {
    return new Set((session?.symbols || []).map(x => String(x?.symbol || '').toUpperCase()).filter(Boolean));
  }
  function selectCandidatesDetailed(candidates, limit = 12, history = []) {
    const max = Math.max(1, Math.min(15, Math.floor(Number(limit) || 12)));
    const seen = new Set();
    const eligible = (Array.isArray(candidates) ? candidates : []).filter(item => {
      const symbol = symbolOf(item);
      if (!symbol || !item?.coin || !item?.op || item.op.surveillanceEligible !== true || seen.has(symbol)) return false;
      seen.add(symbol);
      return true;
    }).slice().sort(rank);

    const executionEligibleCount = eligible.filter(x => x.op.executionEligible === true).length;
    const surveillanceOnlyCount = eligible.length - executionEligibleCount;
    const recent = (Array.isArray(history) ? history : []).slice(-2).reverse();
    const previousSymbols = recent[0] ? sessionSymbols(recent[0]) : new Set();
    const twoSessionSymbols = new Set(recent.flatMap(s => [...sessionSymbols(s)]));
    const newSlots = Math.floor(max * 0.7);
    const returningSlots = max - newSlots;

    // New-to-previous-session candidates fill 70% first; candidates absent from both
    // recent sessions are preferred over candidates seen one session earlier.
    const fresh = eligible.filter(x => !previousSymbols.has(symbolOf(x)));
    fresh.sort((a, b) => {
      const aRested = twoSessionSymbols.has(symbolOf(a)) ? 1 : 0;
      const bRested = twoSessionSymbols.has(symbolOf(b)) ? 1 : 0;
      return aRested - bRested || rank(a, b);
    });
    const selected = [];
    const selectedSymbols = new Set();
    function add(item, tier, reason) {
      const symbol = symbolOf(item);
      if (!symbol || selectedSymbols.has(symbol) || selected.length >= max) return;
      selectedSymbols.add(symbol);
      selected.push({ ...item, selectionTier: tier, selectionReason: reason });
    }
    for (const item of fresh.slice(0, newSlots)) {
      add(item, twoSessionSymbols.has(symbolOf(item)) ? 'new-after-break' : 'new-or-rested',
        twoSessionSymbols.has(symbolOf(item)) ? 'در جلسه قبل نبوده؛ در جلسه ماقبل حضور داشته است' : 'در دو جلسه اخیر حضور نداشته است');
    }

    // The remaining 30% can retain a strong candidate from the previous session.
    // 
    // only when they remain strong relative to the current qualified pool.
    const rankValues = eligible.map(x => score(x.op.rankingScore ?? x.op.priority ?? x.op.opportunityScore)).sort((a,b)=>a-b);
    const tradeValues = eligible.map(x => score(x.op.tradeabilityScore)).sort((a,b)=>a-b);
    const median = values => values.length ? values[Math.floor((values.length - 1) / 2)] : 0;
    const medianRank = median(rankValues), medianTrade = median(tradeValues);
    const strong = item =>
      score(item.op.rankingScore ?? item.op.priority ?? item.op.opportunityScore) >= medianRank &&
      score(item.op.tradeabilityScore) >= medianTrade;
    const returning = eligible.filter(x => twoSessionSymbols.has(symbolOf(x)) && strong(x)).sort(rank);
    for (const item of returning.slice(0, returningSlots)) {
      add(item, 'returning-strong', previousSymbols.has(symbolOf(item))
        ? 'فرصت قبلی؛ در هر دو امتیاز نسبی، بالاتر از میانه نامزدهای واجد شرایط است'
        : 'فرصت قوی از جلسات اخیر؛ در هر دو امتیاز نسبی، بالاتر از میانه است');
    }

    // If the 70% pool is sparse, fill only with remaining currently eligible candidates.
    // Repeats from the latest session still have to pass the relative-strength test.
    const fallback = eligible.filter(x => !selectedSymbols.has(symbolOf(x)) &&
      (!previousSymbols.has(symbolOf(x)) || strong(x))).sort((a,b) => {
        const aRecent = twoSessionSymbols.has(symbolOf(a)) ? 1 : 0;
        const bRecent = twoSessionSymbols.has(symbolOf(b)) ? 1 : 0;
        return aRecent - bRecent || rank(a,b);
      });
    for (const item of fallback) {
      add(item, twoSessionSymbols.has(symbolOf(item)) ? 'fallback-strong-repeat' : 'fallback-new',
        twoSessionSymbols.has(symbolOf(item)) ? 'تکمیل ظرفیت با فرصت تکراریِ همچنان قوی' : 'تکمیل ظرفیت با نامزد واجد شرایط جدید');
    }

    return {
      selected,
      eligibleCount: eligible.length,
      executionEligibleCount,
      surveillanceOnlyCount,
      requestedLimit: max,
      newSlots,
      returningSlots,
      newSelected: selected.filter(x => ['new-or-rested','new-after-break','fallback-new'].includes(x.selectionTier)).length,
      returningSelected: selected.filter(x => ['returning-strong','fallback-strong-repeat'].includes(x.selectionTier)).length,
      repeatedFromPrevious: selected.filter(x => previousSymbols.has(symbolOf(x))).length,
      restedFromTwoSessions: selected.filter(x => !twoSessionSymbols.has(symbolOf(x))).length
    };
  }
  function selectCandidates(candidates, limit = 12, history = []) {
    return selectCandidatesDetailed(candidates, limit, history).selected;
  }


  function classifySignalFilter(op, legacySignal = 'pending', legacyEligible = false, legacyDecision = {}, nearWatch = false) {
    if (op?.state === 'ready' && op.executionEligible === true && op.triggerReady === true) return 'ready';
    if (op?.state === 'wait' && op.executionEligible === true) return 'await';
    if (nearWatch === true) return 'near';
    if (legacySignal === 'ready' && legacyEligible === true) return 'mtfReady';
    if (legacySignal === 'await' || (legacySignal === 'ready' && legacyEligible !== true)) {
      if (legacyDecision?.cls === 'hot') return 'riskblocked';
      if (legacyDecision?.cls === 'no') {
        return ['risk_reward', 'risk'].includes(legacyDecision.category) ? 'riskblocked' : 'unconfirmed';
      }
      return 'mtfAwait';
    }
    return String(legacySignal || 'pending');
  }

  function classifyOpportunityBuckets(opportunities, minRR = 2, limits = {}) {
    const nearEntry = [], forming = [], seen = new Set();
    const requiredRR = Number.isFinite(minRR) && minRR > 0 ? minRR : 2;
    const maxSpread = Number.isFinite(limits.maxSpread) && limits.maxSpread >= 0 ? limits.maxSpread : 0.0036;
    const minVolume = Number.isFinite(limits.minVolume) && limits.minVolume > 0 ? limits.minVolume : 10000;
    const maxSupportDistancePct = Number.isFinite(Number(limits.maxSupportDistancePct)) ? Number(limits.maxSupportDistancePct) : 3.5;
    const maxZoneGapPct = Number.isFinite(Number(limits.maxZoneGapPct)) ? Number(limits.maxZoneGapPct) : 0.25;
    const minRankingScore = Number.isFinite(Number(limits.minRankingScore)) ? Number(limits.minRankingScore) : 60;
    const minTradeabilityScore = Number.isFinite(Number(limits.minTradeabilityScore)) ? Number(limits.minTradeabilityScore) : 70;

    for (const op of (Array.isArray(opportunities) ? opportunities : [])) {
      const symbol = String(op?.coin?.nobitexSymbol || op?.coin?.symbol || '').trim().toUpperCase();
      if (!symbol || seen.has(symbol)) continue;
      if (op?.strategyCandidate !== true || op?.surveillanceEligible !== true || op?.state !== 'wait') continue;

      const risk = op?.analysis?.risk || {};
      const decision = op?.decision || {};
      const riskChecks = Array.isArray(decision.risks) ? decision.risks : [];
      // A stale success flag cannot substitute for missing raw values or checks.
      const requiredChecks = ['اسپرد', 'اعتبار داده اجباری', 'نسبت سود به زیان خالص', 'حجم ۲۴ساعته', 'حمایت ساختاری', 'فضای سود تا مقاومت'];
      if (!requiredChecks.every(name => riskChecks.some(x => x?.name === name))) continue;
      const hardRiskPassed = riskChecks.every(x => x?.ok === true);
      const { entry, stopLoss, takeProfit, ceiling, support, spread, rrNet } = risk;
      const volume = op.coin?.volume;
      if (op.analysis?.snapshotMeta?.dataCoherent !== true || risk.integrity?.valid !== true ||
          ![entry, stopLoss, takeProfit, ceiling, support, spread, volume, rrNet].every(Number.isFinite) ||
          !(stopLoss > 0 && stopLoss < entry && entry < takeProfit && takeProfit < ceiling) ||
          !(support > 0 && support <= entry) || (entry - stopLoss) / entry > 0.08 ||
          (ceiling - entry) / entry <= 0.01 || spread < 0 || spread > maxSpread ||
          volume < minVolume || rrNet < requiredRR || op.rrNet !== rrNet || op.spread !== spread ||
          !Array.isArray(op.executionBlockers) || !Array.isArray(decision.rows) || decision.rows.length === 0 ||
          decision.rows.some(x => !x || ![true, false, null].includes(x.ok)) ||
          typeof op.triggerContextReady !== 'boolean' || typeof op.trigger5Ready !== 'boolean' ||
          op.triggerCandidateReady === true || op.triggerReady === true) continue;

      const hardTechnical = (Array.isArray(decision.rows) ? decision.rows : [])
        .filter(x => x?.hard !== false && x?.ok !== true);
      const unknownTechnical = hardTechnical.some(x => x?.ok == null);
      if (unknownTechnical) continue;

      const costPending = (Array.isArray(op.executionBlockers) ? op.executionBlockers : [])
        .some(x => /کارمزد|لغزش|تأیید.*هزینه|فرضیات هزینه/.test(String(x)));
      const framesReady = op.triggerFramesReady === true;
      const framesFresh = op.triggerFresh15 === true && op.triggerFresh5 === true;
      const inEntryZone = op.triggerPriceInZone === true;
      const contextReady = op.triggerContextReady === true;
      const trigger5Ready = op.trigger5Ready === true;
      const triggerLevelValid = Number.isFinite(op.triggerLevel) && op.triggerLevel > 0;
      const price = op.entryReference;
      const low = op.entryLow, high = op.entryHigh;
      let zoneGapPct = 0;
      if (Number.isFinite(price) && price > 0 && Number.isFinite(low) && Number.isFinite(high) && low > 0 && high >= low) {
        if (price < low) zoneGapPct = (low - price) / price * 100;
        else if (price > high) zoneGapPct = (price - high) / price * 100;
      } else {
        zoneGapPct = Infinity;
      }
      const nearZone = zoneGapPct <= maxZoneGapPct;
      const supportDistancePct = (entry - support) / entry * 100;

      // Strict near-entry: all economic/risk gates have passed. Only one of the
      // closed-candle context/trigger checks remains. This is still not an order.
      if (hardRiskPassed && op.executionEligible === true && op.baseReady === true &&
          op.executionBlockers.length === 0 && hardTechnical.length === 0 && supportDistancePct <= 3 &&
          framesReady && framesFresh && inEntryZone && zoneGapPct === 0 && triggerLevelValid &&
          (contextReady !== trigger5Ready)) {
        nearEntry.push({ ...op, proximityKind: 'near-entry', proximityReason: !contextReady
          ? 'مجوزهای پایه اقتصادی و ریسک برقرار است؛ فقط زمینه کندل بسته‌شده ۱۵ دقیقه‌ای باید تأیید شود.'
          : 'مجوزهای پایه اقتصادی و ریسک برقرار است؛ فقط ماشه کندل بسته‌شده ۵ دقیقه‌ای باقی مانده است.' });
        seen.add(symbol);
        continue;
      }

      // Forming/near-confirmation is a display-only watch bucket. It never changes
      // executionEligible, baseReady, risk checks or the buy-alert gate. The only
      // tolerated hard-risk deviation here is support distance between 3.0% and 3.5%.
      // The 3.0% near-entry criterion is not a universal execution gate.
      const supportCheck = riskChecks.find(x => /حمایت ساختاری/.test(String(x?.name || '')));
      const marginalSupport = supportCheck?.ok === false && Number.isFinite(supportDistancePct) &&
        supportDistancePct > 3 && supportDistancePct <= maxSupportDistancePct;
      const otherRiskFailures = riskChecks.filter(x => x?.ok !== true && x !== supportCheck);
      const allowedRiskShape = otherRiskFailures.length === 0 &&
        ((supportCheck?.ok === true && supportDistancePct <= 3) || marginalSupport);
      const onlyAllowedBlockers = (Array.isArray(op.executionBlockers) ? op.executionBlockers : []).every(x =>
        /کارمزد|لغزش|تأیید.*هزینه|فرضیات هزینه/.test(String(x)) ||
        (marginalSupport && /حمایت ساختاری/.test(String(x))));
      const strongCandidate = Number(op.rankingScore ?? op.priority ?? 0) >= minRankingScore ||
        Number(op.tradeabilityScore ?? 0) >= minTradeabilityScore;
      const framesUsable = framesReady && framesFresh && nearZone && triggerLevelValid;
      const formingEligible = op.executionEligible === false && hardTechnical.length <= 2 && strongCandidate &&
        allowedRiskShape && onlyAllowedBlockers && framesUsable;

      if (formingEligible) {
        const reasons = [];
        if (costPending) reasons.push('هزینه معامله، لغزش و حداقل حجم هنوز با شرایط واقعی حساب تطبیق و تأیید نشده‌اند.');
        if (marginalSupport) reasons.push(`فاصله حمایت ${supportDistancePct.toFixed(2)}٪ است و از معیار ۳٫۰۰٪ «نزدیک ورود» بیشتر است. این نماد فقط برای پایش نزدیک نمایش داده می‌شود.`);
        if (hardTechnical.length) reasons.push(`شرط فنی باقی‌مانده: ${hardTechnical.map(x => x.name).join('، ')}.`);
        if (!inEntryZone) reasons.push(`قیمت فعلی حدود ${zoneGapPct.toFixed(3)}٪ بیرون از محدوده ماشه است؛ تا بازگشت قیمت به محدوده، ورود ممنوع است.`);
        if (!contextReady) reasons.push('زمینه ۱۵ دقیقه‌ای هنوز کامل تأیید نشده است.');
        if (!trigger5Ready) reasons.push('ماشه کندل بسته‌شده ۵ دقیقه‌ای هنوز تأیید نشده است.');
        forming.push({ ...op, proximityKind: 'forming', proximityReason: reasons.join(' ') ||
          'الگوی قوی برای پایش نزدیک شناسایی شده است؛ این وضعیت مجوز ورود یا خرید نیست.' });
        seen.add(symbol);
      }
    }

    const rank = (a, b) => score(b.rankingScore ?? b.priority ?? b.opportunityScore) - score(a.rankingScore ?? a.priority ?? a.opportunityScore) ||
      score(b.tradeabilityScore) - score(a.tradeabilityScore) || score(b.opportunityScore) - score(a.opportunityScore);
    nearEntry.sort(rank); forming.sort(rank);
    return { nearEntry, forming, nearEntryCount: nearEntry.length, formingCount: forming.length };
  }

  function remainingMs(session, now = Date.now()) {
    if (!session || !Number.isFinite(Number(session.endsAt))) return 0;
    return Math.max(0, Number(session.endsAt) - Number(now));
  }
  function isExpired(session, now = Date.now()) {
    return !!session && session.status === 'active' && remainingMs(session, now) <= 0;
  }
  function formatCountdown(ms) {
    const seconds = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  }
  function classifyResult(row) {
    const state = String(row?.state || 'unknown');
    const blockers = Array.isArray(row?.blockers) ? row.blockers.map(String) : [];
    const text = blockers.join(' ').toLowerCase();
    if (state === 'ready') return 'trigger-confirmed';
    if (state === 'unavailable' || state === 'pending') return 'data-or-analysis';
    if (/۱۵ دقیقه‌ای در صف|(?:^|[\s/])۱۵ دقیقه|15m/.test(text)) return 'waiting-15m';
    if (/۵ دقیقه‌ای در صف|(?:^|[\s/])۵ دقیقه|5m/.test(text)) return 'waiting-5m';
    if (/مقاومت|ceiling|resistance/.test(text)) return 'resistance';
    if (state === 'wait') return 'waiting-for-trigger';
    if (/r\/r|نسبت سود|بازده خالص|کارمزد|اسپرد|لغزش|risk.reward/.test(text)) return 'risk-reward-or-cost';
    if (/کیفیت|داده|کهنه|تازگ|ناقص|quality|stale|data/.test(text)) return 'data-quality';
    if (/حمایت|روند|الگو|trend|support|pattern/.test(text)) return 'trend-or-structure';
    return 'other-hard-gate';
  }
  function summarizeResults(results) {
    const summary = {
      selected: Array.isArray(results) ? results.length : 0,
      confirmed: 0, waitingForTrigger: 0, waiting15m: 0, waiting5m: 0, dataOrAnalysis: 0,
      resistance: 0, riskRewardOrCost: 0, dataQuality: 0,
      trendOrStructure: 0, otherHardGate: 0
    };
    for (const row of (Array.isArray(results) ? results : [])) {
      const state = String(row?.state || 'unknown');
      const blockers = Array.isArray(row?.blockers) ? row.blockers.map(String) : [];
      const text = blockers.join(' ').toLowerCase();
      if (state === 'ready') { summary.confirmed++; continue; }
      if (state === 'unavailable' || state === 'pending') summary.dataOrAnalysis++;
      const has15m = /(?:^|[\s/])۱۵ دقیقه|15m/.test(text);
      const has5m = /(?:^|[\s/])۵ دقیقه|5m/.test(text);
      if (has15m) summary.waiting15m++;
      if (has5m) summary.waiting5m++;
      if (state === 'wait' && !has15m && !has5m) summary.waitingForTrigger++;
      if (/مقاومت|ceiling|resistance/.test(text)) summary.resistance++;
      if (/r\/r|نسبت سود|بازده خالص|کارمزد|اسپرد|لغزش|risk.reward/.test(text)) summary.riskRewardOrCost++;
      if (/کیفیت|داده|کهنه|تازگ|ناقص|quality|stale|data/.test(text)) summary.dataQuality++;
      if (/حمایت|روند|الگو|trend|support|pattern/.test(text)) summary.trendOrStructure++;
      if (state === 'blocked' && !/مقاومت|ceiling|resistance|r\/r|نسبت سود|بازده خالص|کارمزد|اسپرد|لغزش|risk.reward|کیفیت|داده|کهنه|تازگ|ناقص|quality|stale|حمایت|روند|الگو|trend|support|pattern/.test(text)) summary.otherHardGate++;
    }
    return summary;
  }
  return Object.freeze({ selectCandidates, selectCandidatesDetailed, classifyOpportunityBuckets, classifySignalFilter, remainingMs, isExpired, formatCountdown, classifyResult, summarizeResults });
});
