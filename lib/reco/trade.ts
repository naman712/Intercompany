// Trade matching waterfall (section 8.3): seller Sales register vs buyer Purchases register.
import type { CompanyMaster, IcRecord, RecoParams } from '../types';
import { normKey, digitRuns, prefixKey, rangeKeys, poKey, isStatementKey, isConsolidatedText, damerauLevenshtein, classifyAmountDiff, cents } from './keys';
import { findSubset } from './subsetSum';
import type { FxTable, MatchGroup, TradeClassification } from './model';
import { daysBetween, r2 } from './model';

type Src = 'REFERENCE' | 'ASSIGNMENT' | 'TEXT';
const RESERVED = '__booked_to_other_partner__';
const LV_EXACT = 1, LV_NORM = 2, LV_PREFIX = 3, LV_TAIL = 4, LV_RANGE = 5;

interface SellerDoc {
  idx: number; rec: IcRecord; seller: string; buyer: string; inv: string; norm: string; tail: number | null;
  isCn: boolean; cents: number; ccy: string; date: string; po: string | null; groupId: string | null; dupGroupId?: string;
}
interface Field { src: Src; raw: string; norm: string; runs: number[]; prefix: string | null; ranges: { lo: number; hi: number }[] }
interface BuyerDoc {
  idx: number; rec: IcRecord; buyer: string; vendorCompany: string | null; vendorKind: 'IC' | 'LOOKALIKE' | 'OTHER';
  cents: number; ccy: string; date: string; fields: Field[]; statement: boolean; consolText: boolean; groupId: string | null;
}
interface Hit { s: SellerDoc; level: number; src: Src }

export interface TradeOutput { groups: MatchGroup[]; classification: TradeClassification[]; unmatchedBuyers: { rec: IcRecord; reasonCode: string; seller: string | null }[] }

export function runTrade(records: IcRecord[], companies: CompanyMaster[], params: RecoParams, fx: FxTable, nextId: () => string): TradeOutput {
  const asOf = params.asOfDate;
  const norm = params.normalisation;
  const codeByCustomer = new Map<string, string>();
  const codeByVendor = new Map<string, string>();
  const lookalike = new Map<string, string>();
  for (const c of companies) {
    codeByCustomer.set(c.icCustomerNo, c.code);
    codeByVendor.set(c.icVendorNo, c.code);
    for (const l of c.lookalikeVendors) lookalike.set(l.vendorNo, c.code);
  }
  const localCcy = new Map(companies.map((c) => [c.code, c.currency]));

  // ---------- prepare seller documents ----------
  const sellers: SellerDoc[] = [];
  for (const r of records) {
    if (r.dataType !== 'SALES' || !r.postingDate || r.postingDate > asOf) continue;
    const buyer = r.partnerCode || codeByCustomer.get(r.customerNo ?? '') || null;
    if (!buyer || buyer === r.companyCode) continue;
    const inv = (r.invoiceNoLegal ?? r.reference ?? '').trim();
    sellers.push({
      idx: sellers.length, rec: r, seller: r.companyCode, buyer, inv, norm: normKey(inv),
      tail: (() => { const m = inv.match(/(\d+)(?!.*\d)/); return m ? Number(m[1]) : null; })(),
      isCn: r.docType === 'G2' || r.amountDc < 0, cents: cents(r.amountDc), ccy: r.docCurrency, date: r.postingDate, po: poKey(r.poNumber), groupId: null,
    });
  }
  // ---------- prepare buyer documents ----------
  const buyers: BuyerDoc[] = [];
  for (const r of records) {
    if (r.dataType !== 'PURCHASE' || !r.postingDate || r.postingDate > asOf) continue;
    let vendorCompany = codeByVendor.get(r.vendorNo ?? '') ?? null;
    let vendorKind: BuyerDoc['vendorKind'] = 'IC';
    if (!vendorCompany && r.partnerCode) vendorCompany = r.partnerCode;
    if (!vendorCompany) {
      const l = lookalike.get(r.vendorNo ?? '');
      vendorCompany = l ?? null;
      vendorKind = l ? 'LOOKALIKE' : 'OTHER';
    }
    const fields: Field[] = [];
    const mk = (src: Src, raw: string | null | undefined) => {
      if (!raw || !raw.trim()) return;
      fields.push({
        src, raw, norm: normKey(raw),
        runs: norm.numericTail || norm.listKeys ? digitRuns(raw).map((d) => d.value) : [],
        prefix: norm.prefixKeys ? prefixKey(raw, src === 'TEXT' ? 50 : 16) : null,
        ranges: norm.rangeKeys ? rangeKeys(raw) : [],
      });
    };
    mk('REFERENCE', r.reference);
    mk('ASSIGNMENT', r.assignment);
    mk('TEXT', r.itemText);
    buyers.push({
      idx: buyers.length, rec: r, buyer: r.companyCode, vendorCompany, vendorKind, cents: cents(r.amountDc), ccy: r.docCurrency, date: r.postingDate, fields,
      statement: norm.statementKeys && (isStatementKey(r.reference) || isStatementKey(r.itemText)), consolText: isConsolidatedText(r.itemText), groupId: null,
    });
  }
  buyers.sort((a, b) => a.date.localeCompare(b.date) || a.rec.docNo.localeCompare(b.rec.docNo));
  buyers.forEach((b, i) => (b.idx = i));

  // index sellers per pair
  const pairKey = (s: string, b: string) => `${s}>${b}`;
  const sellersByPair = new Map<string, SellerDoc[]>();
  for (const s of sellers) {
    const k = pairKey(s.seller, s.buyer);
    if (!sellersByPair.has(k)) sellersByPair.set(k, []);
    sellersByPair.get(k)!.push(s);
  }
  const sellersOfBuyer = (b: BuyerDoc, sellerCode: string | null) => (sellerCode ? sellersByPair.get(pairKey(sellerCode, b.buyer)) ?? [] : []);

  // ---------- key hits ----------
  const hitCache = new Map<string, Hit[]>();
  function hitsFor(b: BuyerDoc, sellerCode: string | null): Hit[] {
    const ck = `${b.idx}|${sellerCode}`;
    const c = hitCache.get(ck);
    if (c) return c;
    const out: Hit[] = [];
    for (const s of sellersOfBuyer(b, sellerCode)) {
      let best: Hit | null = null;
      for (const f of b.fields) {
        let lv = 99;
        if (f.src === 'REFERENCE' && f.raw === s.inv) lv = LV_EXACT;
        else if (norm.normalisedKey && s.norm.length >= 6 && f.norm.includes(s.norm)) lv = LV_NORM;
        else if (norm.prefixKeys && f.prefix && f.prefix.length >= 6 && s.norm.startsWith(f.prefix)) lv = LV_PREFIX;
        else if (norm.numericTail && s.tail !== null && s.tail >= 1000 && f.runs.includes(s.tail)) lv = LV_TAIL;
        else if (norm.rangeKeys && s.tail !== null && f.ranges.some((r) => s.tail! >= r.lo && s.tail! <= r.hi)) lv = LV_RANGE;
        if (lv < 99) {
          // first field (REFERENCE → ASSIGNMENT → TEXT) that carries the number decides the source
          if (!best) best = { s, level: lv, src: f.src };
          else if (lv < best.level) best = { s, level: lv, src: best.src };
        }
      }
      if (best) out.push(best);
    }
    hitCache.set(ck, out);
    return out;
  }
  const srcReason = (h: Hit) =>
    h.src === 'REFERENCE' ? (h.level === LV_EXACT ? 'MATCHED_EXACT' : 'MATCHED_REF_FORMAT') : h.src === 'ASSIGNMENT' ? 'MATCHED_REF_IN_ASSIGNMENT' : 'MATCHED_REF_IN_TEXT';
  const srcConfidence = (h: Hit) => (h.level === LV_EXACT && h.src === 'REFERENCE' ? 100 : h.level <= LV_NORM ? 95 : 90);
  const sameSign = (b: BuyerDoc, s: SellerDoc) => Math.sign(b.cents) === Math.sign(s.cents);

  // ---------- group creation ----------
  const groups: MatchGroup[] = [];
  const sellerOverride = new Map<number, string>(); // seller idx → reason override (duplicate)
  function makeGroup(ss: SellerDoc[], bs: BuyerDoc[], ruleId: string, reasonCode: string, confidence: number, note?: string, status: MatchGroup['status'] = 'AUTO'): MatchGroup {
    const sumS = ss.reduce((a, s) => a + s.cents, 0);
    const sumB = bs.reduce((a, b) => a + (b.ccy === (ss[0]?.ccy ?? b.ccy) ? b.cents : 0), 0);
    const ccy = ss[0]?.ccy ?? bs[0]?.ccy ?? 'USD';
    let diffDc = (sumS - sumB) / 100;
    let diffGc = fx.toUsd(diffDc, ccy, asOf);
    if (ss.length && bs.length && bs.some((b) => b.ccy !== ccy)) {
      // wrong currency: compare in USD at closing rate
      const usdS = ss.reduce((a, s) => a + fx.toUsd(s.cents / 100, s.ccy, asOf), 0);
      const usdB = bs.reduce((a, b) => a + fx.toUsd(b.cents / 100, b.ccy, asOf), 0);
      diffGc = usdS - usdB;
      diffDc = NaN;
    }
    const g: MatchGroup = {
      id: nextId(), companyA: ss[0]?.seller ?? bs[0]?.vendorCompany ?? '', companyB: ss[0]?.buyer ?? bs[0]?.buyer ?? '',
      stream: 'TRADE', ruleId, confidence, cardinality: ss.length === 1 && bs.length === 1 ? '1:1' : ss.length > 1 && bs.length === 1 ? 'N:1' : ss.length === 1 && bs.length > 1 ? '1:N' : ss.length === 0 ? '0:1' : bs.length === 0 ? '1:0' : 'N:M',
      status, currency: ccy, differenceDc: isNaN(diffDc) ? 0 : r2(diffDc), differenceGc: r2(diffGc), reasonCode, note,
      items: [...ss.map((s) => ({ recordId: s.rec.id, side: 'A' as const, amountDc: s.rec.amountDc })), ...bs.map((b) => ({ recordId: b.rec.id, side: 'B' as const, amountDc: b.rec.amountDc }))],
    };
    groups.push(g);
    for (const s of ss) if (!s.groupId) s.groupId = g.id;
    for (const b of bs) b.groupId = g.id;
    return g;
  }
  const freeSellers = (list: SellerDoc[]) => list.filter((s) => !s.groupId);
  const unmatchedBuyers = () => buyers.filter((b) => !b.groupId);

  // ---------- P1–P3: key + equal amount, strongest level first ----------
  for (const level of [LV_EXACT, LV_NORM, LV_PREFIX, LV_TAIL]) {
    for (const b of unmatchedBuyers()) {
      if (b.vendorKind !== 'IC') continue;
      const hs = hitsFor(b, b.vendorCompany).filter((h) => h.level <= level && !h.s.groupId && h.s.ccy === b.ccy && h.s.cents === b.cents);
      if (!hs.length) continue;
      const minLv = Math.min(...hs.map((h) => h.level));
      const top = hs.filter((h) => h.level === minLv);
      if (top.length !== 1) continue;
      const h = top[0];
      const rule = h.level === LV_EXACT && h.src === 'REFERENCE' ? 'P1' : h.level <= LV_NORM ? 'P2' : 'P3';
      if (h.src !== 'REFERENCE') {
        // the reference field holds something else: a typo of the number or the PO number decides the scenario
        const refField = b.fields.find((f) => f.src === 'REFERENCE');
        const refPo = poKey(b.rec.reference);
        if (refField && typoKind(refField.norm, h.s.norm)) { makeGroup([h.s], [b], 'P5', 'MATCHED_REF_TYPO', 85, `Reference ${b.rec.reference} is a typo; number also found in ${h.src.toLowerCase()}`); continue; }
        if (refPo && (refPo === h.s.po || refPo === poKey(b.rec.poNumber))) { makeGroup([h.s], [b], 'P4', 'MATCHED_PO_REFERENCE', 90, `Reference holds PO ${refPo}; number also found in ${h.src.toLowerCase()}`); continue; }
      }
      makeGroup([h.s], [b], rule, srcReason(h), srcConfidence(h));
    }
  }

  // ---------- P4: PO number used as reference ----------
  if (norm.poKeys) {
    for (const b of unmatchedBuyers()) {
      if (b.vendorKind !== 'IC') continue;
      const refPo = poKey(b.rec.reference) ?? poKey(b.rec.assignment);
      if (!refPo) continue;
      const pairSellers = freeSellers(sellersOfBuyer(b, b.vendorCompany)).filter((s) => s.ccy === b.ccy && s.cents === b.cents);
      let c = pairSellers.filter((s) => s.po === refPo);
      if (!c.length && refPo === poKey(b.rec.poNumber)) c = pairSellers.filter((s) => !s.po && Math.abs(daysBetween(s.date, b.date)) <= params.comboWindowDays);
      if (c.length === 1) makeGroup([c[0]], [b], 'P4', 'MATCHED_PO_REFERENCE', 90);
    }
  }

  // ---------- P5: fuzzy reference (one transposition / one character) ----------
  for (const b of unmatchedBuyers()) {
    if (b.vendorKind !== 'IC') continue;
    const cands = freeSellers(sellersOfBuyer(b, b.vendorCompany)).filter((s) => s.ccy === b.ccy && s.cents === b.cents && typoHit(b, s));
    const swaps = cands.filter((s) => typoHit(b, s) === 'SWAP');
    const pick = cands.length === 1 ? cands[0] : swaps.length === 1 ? swaps[0] : null;
    if (pick) makeGroup([pick], [b], 'P5', 'MATCHED_REF_TYPO', 85);
  }

  // ---------- P8: one seller doc → several buyer entries (split) ----------
  for (const pairList of sellersByPair.values()) {
    for (const s of freeSellers(pairList)) {
      const bs = unmatchedBuyers().filter((b) => b.vendorKind === 'IC' && b.vendorCompany === s.seller && b.buyer === s.buyer && b.ccy === s.ccy && sameSign(b, s) && Math.abs(b.cents) < Math.abs(s.cents) && hitsFor(b, s.seller).some((h) => h.s === s && h.level <= LV_TAIL));
      if (bs.length >= 2) {
        const sub = findSubset(bs.map((b) => ({ id: String(b.idx), cents: b.cents })), s.cents, { maxSize: 3, minSize: 2 });
        if (sub) { makeGroup([s], sub.map((i) => buyers[Number(i)]), 'P8', 'SPLIT_POSTING', 80); continue; }
      }
      const part1 = bs.filter((b) => /\bpart\s*1\b/i.test(b.rec.itemText ?? ''));
      if (part1.length === 1 && bs.length === 1) makeGroup([s], part1, 'P8', 'SPLIT_POSTING', 70, 'Part 2 not yet booked by buyer (after cut-off)');
    }
  }

  // ---------- P12a: cross-partner search by key + equal amount ----------
  const crossPartner = (byKeyOnly: boolean) => {
    for (const pairList of sellersByPair.values()) {
      for (const s of freeSellers(pairList)) {
        const cands: { b: BuyerDoc; level: number }[] = [];
        for (const b of unmatchedBuyers()) {
          if (b.buyer !== s.buyer || (b.vendorKind === 'IC' && b.vendorCompany === s.seller)) continue;
          if (!sameSign(b, s)) continue;
          const h = hitsFor(b, s.seller).find((x) => x.s === s);
          const amountOk = b.ccy === s.ccy ? b.cents === s.cents : false;
          if (h && amountOk) cands.push({ b, level: h.level });
          else if (!byKeyOnly && amountOk && Math.abs(daysBetween(s.date, b.date)) <= params.amountDateWindowDays && (s.po && s.po === poKey(b.rec.poNumber))) cands.push({ b, level: 9 });
        }
        if (!cands.length) continue;
        const minLv = Math.min(...cands.map((c) => c.level));
        const top = cands.filter((c) => c.level === minLv);
        if (top.length !== 1) continue;
        const b = top[0].b;
        // One-to-one reconciliation: a pair compares only the seller's ledger for the buyer with the buyer's ledger for
        // the seller. This buyer booked it against another partner (or a third-party vendor), so the two are NOT matched
        // across pairs. They are only held back so no other rule pairs them by mistake, and are released before the
        // leftovers: the seller's document is then missing in its pair, the buyer's shows in the pair it was booked to.
        s.groupId = RESERVED; b.groupId = RESERVED;
      }
    }
  };
  crossPartner(true);

  // ---------- P7a: many seller docs → one buyer entry (exact sum) ----------
  const consolidated = (allowDifference: boolean, generic: boolean) => {
    const shortCands: { b: BuyerDoc; sets: ShortSet[] }[] = [];
    // most constrained buyer entries first (explicit numbers, then a stated invoice count)
    const order = unmatchedBuyers().map((b) => ({ b, w: hitsFor(b, b.vendorCompany).filter((h) => !h.s.groupId && h.level !== LV_PREFIX && h.level !== LV_RANGE).length * 10 + (statedCount(b.rec.itemText) ? 5 : 0) }));
    order.sort((x, y) => y.w - x.w || x.b.idx - y.b.idx);
    for (const { b } of order) {
      if (b.groupId) continue;
      if (b.vendorKind !== 'IC') continue;
      const pairSellers = sellersOfBuyer(b, b.vendorCompany);
      const hs = hitsFor(b, b.vendorCompany).filter((h) => !h.s.groupId && h.s.ccy === b.ccy);
      const strong = hs.filter((h) => h.level !== LV_PREFIX && h.level !== LV_RANGE);
      const ranged = hs.filter((h) => h.level === LV_RANGE);
      const keyed = strong.length >= 2 || ranged.length >= 1 || b.statement || b.consolText || (strong.length === 1 && Math.abs(b.cents) > Math.abs(strong[0].s.cents));
      if (!keyed && !generic) continue;
      const lo = b.date, windowStart = addDaysIso(lo, -params.comboWindowDays), windowEnd = lo;
      const pool = freeSellers(pairSellers).filter((s) => s.ccy === b.ccy && s.date >= windowStart && s.date <= windowEnd);
      const required = strong.map((h) => h.s);
      for (const r of required) if (!pool.includes(r)) pool.push(r);
      const pref = new Set([...required, ...ranged.map((h) => h.s)]);
      pool.sort((x, y) => Number(pref.has(y)) - Number(pref.has(x)) || Math.abs(daysBetween(x.date, b.date)) - Math.abs(daysBetween(y.date, b.date)));
      const items = pool.map((s) => ({ id: String(s.idx), cents: s.cents }));
      let sub: string[] | null = null;
      if (!allowDifference) {
        sub = findSubset(items, b.cents, { required: required.map((s) => String(s.idx)), maxSize: params.comboMaxDocs, maxCandidates: 30 });
        if (!sub && required.length) {
          // the reference may hold only one of the invoices (first / last): retry with ranged + preferred docs only as preference
          sub = findSubset(items, b.cents, { required: required.length >= 2 ? required.map((s) => String(s.idx)) : [], maxSize: params.comboMaxDocs, maxCandidates: 30 });
          if (sub && required.length === 1 && !sub.includes(String(required[0].idx))) sub = null;
        }
        if (sub) {
          makeGroup(sub.map((i) => sellers[Number(i)]), [b], 'P7', 'CONSOLIDATED_POSTING', 80, `${sub.length} seller documents in one buyer entry`);
        }
      } else {
        // buyer short-booked one member of the consolidation: find the set (incl. credit notes) whose total exceeds the
        // buyer amount by 1–15% of exactly one invoice, preferring sets that contain the key-indicated documents
        if (!(strong.length + ranged.length >= 1 || b.statement || b.consolText)) continue;
        const pool2 = items.slice(0, 16);
        const prefIds = new Set([...pref].map((x) => String(x.idx)));
        const reqIds = strong.map((h) => String(h.s.idx));
        const sets = findShortSubsets(pool2, b.cents, reqIds, prefIds, params.comboMaxDocs, statedCount(b.rec.itemText));
        if (sets.length) shortCands.push({ b, sets });
      }
    }
    if (!allowDifference) return;
    // joint assignment per pair & currency: disjoint sets that match the most entries and cover the most documents
    const byPair = new Map<string, { b: BuyerDoc; sets: ShortSet[] }[]>();
    for (const c of shortCands) {
      const k = `${c.b.vendorCompany}>${c.b.buyer}|${c.b.ccy}`;
      if (!byPair.has(k)) byPair.set(k, []);
      byPair.get(k)!.push(c);
    }
    for (const list of byPair.values()) {
      const cap = list.length > 3 ? 25 : 200;
      let best: { pick: (ShortSet | null)[]; score: number[] } | null = null;
      const cur: (ShortSet | null)[] = [];
      const used = new Set<string>();
      const better = (a: number[], b2: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b2[i]) return a[i] > b2[i]; return false; };
      const dfs = (i: number) => {
        if (i === list.length) {
          const chosen = cur.filter(Boolean) as ShortSet[];
          const nM = chosen.reduce((a, x) => a + x.ids.length, 0), nP = chosen.reduce((a, x) => a + x.pref, 0), gp = -chosen.reduce((a, x) => a + x.gap, 0);
          void nM;
          const score = [chosen.length, nP, gp];
          if (!best || better(score, best.score)) best = { pick: [...cur], score };
          return;
        }
        for (const set of list[i].sets.slice(0, cap)) {
          if (set.ids.some((x) => used.has(x))) continue;
          set.ids.forEach((x) => used.add(x)); cur.push(set);
          dfs(i + 1);
          cur.pop(); set.ids.forEach((x) => used.delete(x));
        }
        cur.push(null); dfs(i + 1); cur.pop();
      };
      dfs(0);
      const res = best as { pick: (ShortSet | null)[] } | null;
      res?.pick.forEach((set, i) => {
        if (!set) return;
        const b = list[i].b;
        const ss = set.ids.map((x) => sellers[Number(x)]);
        const shortDoc = sellers[Number(set.shortId)];
        makeGroup(ss, [b], 'P7', 'CONSOLIDATED_POSTING', 70, `SHORT_IN_CONSOLIDATION: ${shortDoc.inv} booked short by ${(set.gap / 100).toFixed(2)} ${b.ccy}`);
      });
    }
  };
  consolidated(false, false);

  // ---------- P9: duplicates ----------
  for (const b of unmatchedBuyers()) {
    if (b.vendorKind !== 'IC') continue;
    const hs = hitsFor(b, b.vendorCompany).filter((h) => h.level <= LV_TAIL && h.s.groupId && h.s.ccy === b.ccy && h.s.cents === b.cents);
    const dupe = hs.find((h) => { const g = groups.find((x) => x.id === h.s.groupId); return g && g.cardinality === '1:1'; });
    if (dupe) {
      // The seller's invoice is already matched to the first booking, so it is not repeated here: the duplicate item
      // holds only the buyer's second booking (it is linked to the invoice through dupGroupId for the classification).
      const g = makeGroup([], [b], 'P9', 'DUPLICATE_POSTING', 90, `Second booking of ${dupe.s.inv} by ${b.buyer} – the invoice is already matched to the first booking`);
      dupe.s.dupGroupId = g.id;
      sellerOverride.set(dupe.s.idx, 'DUPLICATE_POSTING');
    }
  }

  // ---------- P6: key match with amount difference ----------
  const deferredOther: { s: SellerDoc; b: BuyerDoc }[] = [];
  for (const b of unmatchedBuyers()) {
    if (b.vendorKind !== 'IC') continue;
    let hs = hitsFor(b, b.vendorCompany).filter((h) => h.level <= LV_TAIL && !h.s.groupId && h.s.ccy === b.ccy && sameSign(b, h.s));
    if (!hs.length) {
      const t = freeSellers(sellersOfBuyer(b, b.vendorCompany)).filter((s) => s.ccy === b.ccy && sameSign(b, s) && typoHit(b, s));
      hs = t.map((s) => ({ s, level: LV_TAIL, src: 'REFERENCE' as Src }));
    }
    if (!hs.length) continue;
    const minLv = Math.min(...hs.map((h) => h.level));
    const top = hs.filter((h) => h.level === minLv);
    if (top.length !== 1) continue;
    const s = top[0].s;
    const cls = classifyAmountDiff(s.rec.amountDc, b.rec.amountDc, params.roundingTolerance);
    if (cls === 'AMT_OTHER') { deferredOther.push({ s, b }); continue; }
    makeGroup([s], [b], 'P6', cls, 80);
  }

  // ---------- P7b: consolidated with difference ----------
  consolidated(true, false);

  // ---------- P10: wrong currency ----------
  for (const b of unmatchedBuyers()) {
    if (b.vendorKind !== 'IC' || b.ccy !== (localCcy.get(b.buyer) ?? b.rec.localCurrency)) continue;
    const cands = freeSellers(sellersOfBuyer(b, b.vendorCompany)).filter((s) => {
      if (s.ccy === b.ccy || !sameSign(b, s)) return false;
      const conv = fx.convert(s.rec.amountDc, s.ccy, b.ccy, b.date);
      return Math.abs(conv - b.rec.amountDc) <= Math.abs(conv) * 0.01;
    });
    const keyed = cands.filter((s) => hitsFor(b, b.vendorCompany).some((h) => h.s === s));
    const pick = keyed.length === 1 ? keyed[0] : cands.length === 1 ? cands[0] : null;
    if (pick) makeGroup([pick], [b], 'P10', 'WRONG_CURRENCY', 75, `Booked ${b.rec.amountDc.toFixed(2)} ${b.ccy} against a ${pick.ccy} invoice`);
  }

  // ---------- P11: amount and date only ----------
  {
    const cand = new Map<number, SellerDoc[]>();
    const rev = new Map<number, BuyerDoc[]>();
    for (const b of unmatchedBuyers()) {
      if (b.vendorKind !== 'IC') continue;
      const cs = freeSellers(sellersOfBuyer(b, b.vendorCompany)).filter((s) => s.ccy === b.ccy && s.cents === b.cents && Math.abs(daysBetween(s.date, b.date)) <= params.amountDateWindowDays);
      cand.set(b.idx, cs);
      for (const s of cs) { if (!rev.has(s.idx)) rev.set(s.idx, []); rev.get(s.idx)!.push(b); }
    }
    for (const b of unmatchedBuyers()) {
      let cs = (cand.get(b.idx) ?? []).filter((s) => !s.groupId);
      if (cs.length > 1) { const po = poKey(b.rec.poNumber); const p = cs.filter((s) => po && s.po === po); if (p.length === 1) cs = p; }
      if (cs.length !== 1) continue;
      const s = cs[0];
      const rb = (rev.get(s.idx) ?? []).filter((x) => !x.groupId);
      if (rb.length > 1) { const po = s.po; const p = rb.filter((x) => po && poKey(x.rec.poNumber) === po); if (!(p.length === 1 && p[0] === b)) continue; }
      makeGroup([s], [b], 'P11', 'MATCHED_AMOUNT_DATE', 70);
    }
  }

  // ---------- P12b: cross-partner by amount/date + PO ----------
  crossPartner(false);

  // ---------- P7c: remaining consolidated candidates (exact subset, no keys) ----------
  consolidated(false, true);

  // ---------- deferred P6 "other" differences ----------
  for (const { s, b } of deferredOther) if (!s.groupId && !b.groupId) makeGroup([s], [b], 'P6', 'AMT_OTHER', 80);

  for (const s of sellers) if (s.groupId === RESERVED) s.groupId = null;
  for (const b of buyers) if (b.groupId === RESERVED) b.groupId = null;

  // ---------- classify what remains ----------
  const timingStart = addDaysIso(asOf, -params.timingWindowDays);
  const classification: TradeClassification[] = [];
  for (const s of sellers) {
    if (s.groupId) {
      const g = groups.find((x) => x.id === s.groupId)!;
      let reason = sellerOverride.get(s.idx) ?? g.reasonCode;
      classification.push({ sellerRecordId: s.rec.id, reasonCode: reason, groupId: s.dupGroupId ?? s.groupId, buyerRecordIds: groupBuyerIds(groups, s) });
      continue;
    }
    const reason = s.isCn ? 'CN_NOT_BOOKED' : s.date > timingStart ? 'TIMING_CUTOFF' : 'NOT_BOOKED_BY_BUYER';
    const g = makeGroup([s], [], 'U', reason, 60);
    classification.push({ sellerRecordId: s.rec.id, reasonCode: reason, groupId: g.id, buyerRecordIds: [] });
  }
  const unmatched: TradeOutput['unmatchedBuyers'] = [];
  for (const b of unmatchedBuyers()) {
    if (b.vendorKind !== 'IC') continue; // not booked in an intercompany vendor ledger: belongs to no pair
    unmatched.push({ rec: b.rec, reasonCode: 'NOT_IN_SELLER_BOOKS', seller: b.vendorCompany });
    makeGroup([], [b], 'U', 'NOT_IN_SELLER_BOOKS', 60);
  }
  // fix company A/B for buyer-only groups
  for (const g of groups) if (g.cardinality === '0:1') {
    const b = buyers.find((x) => x.rec.id === g.items[0].recordId)!;
    g.companyA = b.vendorCompany ?? '';
    g.companyB = b.buyer;
    g.currency = b.ccy;
    g.differenceDc = r2(-b.cents / 100);
    g.differenceGc = r2(fx.toUsd(-b.cents / 100, b.ccy, asOf));
  }
  return { groups, classification, unmatchedBuyers: unmatched };
}

function groupBuyerIds(groups: MatchGroup[], s: SellerDoc): string[] {
  const ids = new Set<string>();
  for (const gid of [s.groupId, s.dupGroupId]) {
    const g = groups.find((x) => x.id === gid);
    g?.items.filter((i) => i.side === 'B').forEach((i) => ids.add(i.recordId));
  }
  return [...ids];
}

/** one adjacent transposition ('SWAP') or one substituted character ('SUB') between equal-length keys */
function typoKind(a: string, b: string): 'SWAP' | 'SUB' | null {
  if (a.length !== b.length || a === b || b.length < 8) return null;
  if (damerauLevenshtein(a, b) !== 1) return null;
  const diff = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0);
  return diff.length === 2 && diff[1] === diff[0] + 1 ? 'SWAP' : 'SUB';
}

function typoHit(b: BuyerDoc, s: SellerDoc): 'SWAP' | 'SUB' | null {
  let best: 'SWAP' | 'SUB' | null = null;
  for (const f of b.fields) {
    const tokens = f.src === 'TEXT' ? f.raw.split(/\s+/).map(normKey) : [f.norm];
    for (const t of tokens) { const k = typoKind(t, s.norm); if (k === 'SWAP') return k; if (k) best = k; }
  }
  return best;
}

// a member booked short inside a consolidation behaves like a price dispute: 1.5%–8% of that invoice
const SHORT_MIN = 0.015, SHORT_MAX = 0.08;

interface ShortSet { ids: string[]; gap: number; shortId: string; pref: number }

/** All subsets (2..maxSize, containing `required`) whose sum exceeds `target` by 1–15% of one positive member; best first. */
function findShortSubsets(items: { id: string; cents: number }[], target: number, required: string[], pref: Set<string>, maxSize: number, invoiceCount: number | null): ShortSet[] {
  const req = items.filter((i) => required.includes(i.id));
  if (req.length !== required.length) return [];
  const pool = items.filter((i) => !required.includes(i.id));
  const out: ShortSet[] = [];
  const chosen: number[] = [];
  const evaluate = () => {
    const set = [...req, ...chosen.map((i) => pool[i])];
    if (set.length < 2) return;
    if (invoiceCount && set.filter((m) => m.cents > 0).length !== invoiceCount) return;
    const gap = set.reduce((a, i) => a + i.cents, 0) - target;
    if (gap <= 0) return;
    const shorts = set.filter((m) => m.cents > 0 && gap >= m.cents * SHORT_MIN && gap <= m.cents * SHORT_MAX).sort((a, b) => b.cents - a.cents);
    if (!shorts.length) return;
    out.push({ ids: set.map((m) => m.id), gap, shortId: shorts[0].id, pref: set.filter((m) => pref.has(m.id)).length });
  };
  const dfs = (start: number, left: number) => {
    evaluate();
    if (left === 0) return;
    for (let i = start; i < pool.length; i++) { chosen.push(i); dfs(i + 1, left - 1); chosen.pop(); }
  };
  dfs(0, maxSize - req.length);
  return out.sort((a, b) => b.pref - a.pref || a.gap - b.gap);
}

/** "Consolidated 3 invoices" → 3 */
function statedCount(text: string | null | undefined): number | null {
  const m = String(text ?? '').match(/consolidated\s+(\d+)\s+invoices/i);
  return m ? Number(m[1]) : null;
}

function addDaysIso(iso: string, d: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
}
