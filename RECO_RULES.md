# Reconciliation rules (as implemented)

This file describes what the engine in `lib/reco/` actually does. The defaults below are the values in `DEFAULT_PARAMS` (`lib/types.ts`). The controller can change any of them under **Settings → Reconciliation parameters** and **Reference normalisation**; a change applies from the next run.

| Parameter | Default |
|---|---|
| Cut-off (as-of) date | 30-Nov-2026 |
| Exact amount tolerance | 0.00 (document currency) |
| Rounding tolerance | 1.00 |
| Amount/date match window | ± 20 days |
| Combination window / max documents | 45 days / 6 |
| Timing window before cut-off | 12 days |
| Cash in transit | 5 business days |
| Bank charge tolerance on receipts | 75.00 |
| India WHT rates | 10%, 5%, 15% |
| Matrix green tolerance | USD 1,000 or 0.1% of pair turnover |

Amounts are compared in **document currency**. USD figures use the closing rate for the as-of date (the FX table, loaded from the key's FX_Rates sheet). When an amount is converted, the cent residue left over goes to its own line, *FX translation rounding*.

---

## 1. Ingestion

1. **Detection.** Each worksheet is scored against weighted header signatures for SALES, PURCHASE, AR, AP and GL. Both the business label and the SAP technical name count, for example `Reference (XBLNR)`. Sample values such as billing type `F2` add to the score. The best type and its confidence are shown in the preview.
2. **Company.** The company comes from the Company Code column. If there is none, it comes from the file name.
3. **Column mapping.** Each canonical field is matched against a list of synonyms. A mapping the user confirms is remembered per header signature, so the next file with the same headers maps itself.
4. **Normalisation.** These formats are read:
   - dates: Excel serial, ISO, `dd.mm.yyyy` and OData `/Date(ms)/`
   - amounts: thousands separators, trailing minus, parentheses
5. **Validation.** A dataset that lacks a required field fails.
6. **Upsert.** Each row is keyed on company, type, document and line. The row hash (sha1) decides whether it counts as *new*, *updated* or *unchanged*.
7. **Same pipeline for uploads and pulls.** An ERP pull pages through the SAP OData API (500 rows a page) and then goes through steps 1–6 exactly like an upload.

## 2. Reference normalisation (section 8.2)

From every reference, assignment and text field the engine derives up to eight kinds of key. Each kind can be turned off in Settings.

| Key | Rule | Example |
|---|---|---|
| Pattern extraction | Company regexes for invoice, credit note and recharge numbers. Each regex runs on the raw text and on the separator-free text | `Ref IN/26-27/001845 Storage` → `IN2627001845` |
| Normalised key | Upper-case and drop everything except A–Z and 0–9 | `IN-26-27-001845` = `IN/26-27/001845` |
| Numeric tail | The last run of 4+ significant digits, leading zeros dropped. Matched only within the same company pair | `001855` → 1855 |
| Prefix key | A reference exactly 16 characters long (the SAP XBLNR limit) matches a seller number that starts with it, after a leading "INV"/"Inv#"/"Ref" is stripped | `INV US26-INV-004` → `US26INV004…` |
| Range key | `a-b`, where a cut-off upper bound is padded with 9s. Span ≤ 60 | `00020456-0002046` → 20456…20469 |
| List key | One key per number in lists joined by `/ , ; + and` | `Inv 001845/001846/001848` |
| Statement key | `SOA MMMYY` or "statement" marks an entry that covers several documents but has no number | `SOA JUL26` |
| PO key | The buyer's PO number against the seller's customer PO, with a leading `PO` stripped | `PO 4520020050` |

For each buyer entry, the **first** field that holds a number sets the source, in the order reference → assignment → text. That source decides between EXACT / REF_FORMAT, REF_IN_ASSIGNMENT and REF_IN_TEXT.

## 3. Trade waterfall (seller Sales register vs buyer Purchases register)

The passes run in the order below. A document matched in one pass is no longer available to later passes. Within a pass, candidates are sorted by key strength, then by date distance, then by document number, so results are deterministic.

| Pass | Rule | Reason code |
|---|---|---|
| P1 | Key equals the legal invoice number exactly, with an equal amount | MATCHED_EXACT |
| P2 | Equal after normalisation (separators, case, leading zeros, prefix/suffix) | MATCHED_REF_FORMAT |
| P3 | Number found in the assignment field, or in free text | MATCHED_REF_IN_ASSIGNMENT / MATCHED_REF_IN_TEXT |
| P4 | The buyer's reference is the seller's customer PO | MATCHED_PO_REFERENCE |
| P5 | Reference one edit away from the seller number (Damerau–Levenshtein ≤ 1, adjacent transposition included), with an equal amount | MATCHED_REF_TYPO |
| P8 | One seller document matches several buyer entries that sum to it | SPLIT_POSTING |
| P12a | Key and amount match, but the buyer booked against a third-party look-alike vendor, the wrong IC partner, or no trading partner | NON_IC_VENDOR / WRONG_TRADING_PARTNER / NO_TRADING_PARTNER |
| P7a | One buyer entry equals the exact sum of 2–6 seller documents within 45 days (bounded subset-sum on integer cents). Entries with explicit numbers, ranges or lists are solved first. Disjoint sets are then assigned jointly per pair and currency | CONSOLIDATED_POSTING |
| P7a′ | Inside a consolidation, one member was booked short by 1–15% of that one invoice | SHORT_IN_CONSOLIDATION |
| P9 | A second buyer entry for a document already matched | DUPLICATE_POSTING |
| P6 | Key match with an amount difference: ≤ 1.00 is rounding; the same digits in another order (difference divisible by 9) is a transposition; the buyer 1–15% lower is a price dispute; anything else is "other" | AMT_ROUNDING / AMT_TRANSPOSITION / AMT_PRICE_DISPUTE / AMT_OTHER |
| P7b | Consolidated entry that carries a difference | CONSOLIDATED_POSTING with difference |
| P10 | Key match, but the buyer booked in another currency. Compared in USD at the closing rate | WRONG_CURRENCY |
| P11 | No key, but the same amount and currency within ± 20 days | MATCHED_AMOUNT_DATE |
| P12b | Cross-partner match on amount, date and PO | as P12a |
| P7c | Remaining exact subsets with no keys | CONSOLIDATED_POSTING |

**Documents left over**

| Case | Reason code |
|---|---|
| Seller document dated within 12 days of cut-off | TIMING_CUTOFF |
| Credit note | CN_NOT_BOOKED |
| Any other seller document | NOT_BOOKED_BY_BUYER |
| Buyer entry with no seller document | NOT_IN_SELLER_BOOKS |

**Manual matches.** A match made by hand on the pair page is stored as a ManualMatch. It locks its records out of every automatic pass in later runs, until someone unmatches it.

## 4. Open items (AR vs AP)

- The seller's AR items for the buyer and the buyer's AP items for the seller are compared per pair and per document currency.
- Each open item links to its trade match group, so the group's reason explains the open difference.
- If the seller's item is still open but the buyer has already paid, the payment explains it: **cash in transit** or **unapplied cash / on account** (see section 5).

## 5. Cash (payer AP payments KZ vs payee AR receipts DZ)

| Rule | Logic | Reason code |
|---|---|---|
| Grouping | Receipt lines are grouped by clearing document. **Gross** = sum of the clearing lines, excluding TDS. **Net** = cash actually received. **Other** = non-TDS residual lines. **WHT** = TDS lines | – |
| C1 | The payment equals any of: gross, net, gross − other, gross − WHT | CASH_MATCHED |
| C2 | Payee received less than gross, the gap is a listed WHT rate of the invoice, and the certificate is pending | WHT_CERT_AWAITED |
| C3 | Paid less (gap above bank-charge tolerance) | SHORT_PAYMENT |
| C3 | Paid more | OVERPAYMENT |
| C3 | Gap ≤ 75.00 | Bank charge; counts as matched |
| C4 | Payment made within 5 business days of cut-off, with no receipt yet | CASH_IN_TRANSIT |
| C4 | Receipt with no invoice applied | UNAPPLIED_CASH |

## 6. Loans & interest (GL)

- **Identifying loans.** The lender holds loan receivable 151000 and the borrower holds loan payable 251000. Lines are tied to each other by the loan ID in their text. Loan IDs map to company pairs through the loan map.
- **L1 principal.** Drawdowns and repayments are compared per loan:
  - a repayment booked by one side only near cut-off → LOAN_REPAYMENT_IN_TRANSIT
  - drawdowns booked in different months → LOAN_DRAWDOWN_TIMING
- **L2 interest.** Monthly accruals are compared per loan and month:
  - ACT/360 vs ACT/365 → DAY_COUNT_BASIS_DIFFERENCE
  - one side kept the old rate after a reset → RATE_RESET_NOT_APPLIED
  - a month with no accrual on one side → ACCRUAL_MISSING
  - interest after repayment → INTEREST_ON_REPAID_PRINCIPAL
  - withholding on interest → INTEREST_WHT
- Agreeing lines get LOAN_MATCHED. Seven field checks per loan are scored against the key.

## 7. Recharges & settlements (GL)

The payer's recharge note number is searched for on the beneficiary side. It counts as a **key hit** when:
- the full number appears; or
- it is contained once both sides are normalised; or
- a truncated prefix or suffix of at least 8 characters matches, ignoring a leading `INV`/`INVNO`; or
- the digit tokens match with leading zeros dropped (`SG-RCH-26-00328` = `SG-RCH-26-328`).

| Rule | Logic | Reason code |
|---|---|---|
| R1 | Key hit with the same amount and currency | MATCHED / REF_FORMAT / REF_IN_TEXT (by where the number sits) |
| R2 | One beneficiary entry equals 2–3 recharges | NETTED_POSTING |
| R3 | Repeat of a matched recharge | DUPLICATE_POSTING |
| R4 | Same amount, opposite sign | SIGN_REVERSED |
| R5 | Key hit with a different amount | AMOUNT_DIFF |
| R6 | Key hit in a different currency | WRONG_CURRENCY |
| R7 | No number: same amount, currency and date window. Text similarity to the payer's description breaks ties | REF_MISSING |
| R8 | Booked without a trading partner or with the wrong one | NO_TRADING_PARTNER / WRONG_TRADING_PARTNER |
| Left over | Nothing found on the beneficiary side | NOT_BOOKED |
| S1 | IC current-account settlement: the settling company's STL lines (Dr 255000) against the receiving company's Cr 155000, matched on reference and amount | SETTLEMENT |
| FX | Local-currency-only revaluation lines | FX_VALUATION |

## 8. Reconciliation statement (per pair)

1. **Ordering.** A pair is unordered. A is always the lower company code.
2. **Balances.** Each balance is that company's IC receivables from the other plus its IC payables to the other, across all streams, translated to USD at the closing rate. Payables carry a negative sign.
3. **Difference.** Difference = balance A + balance B. If the books agreed, it would be 0.
4. **Explained lines.** Every unmatched or partly matched unit (a match group, open item, payment, loan or recharge) is a directional amount carrying a reason code. Units are summed into statement categories:
   - Timing
   - Cash in transit
   - Withholding tax
   - Price disputes and short payments
   - Booked to wrong partner / third-party vendor
   - Credit notes not booked
   - Duplicates, wrong currency and other errors
   - Loan & interest differences
   - FX translation rounding
5. **Unexplained** = difference − total explained. On the seed data it is **0.00 on all 10 pairs**. Any cent residue from translating items one at a time goes to *FX translation rounding*, so nothing is left unexplained by rounding.
6. **Matrix colour.**
   - **Green**: unexplained within tolerance and match rate high.
   - **Amber**: explained differences that need action.
   - **Red**: unexplained above tolerance.
   - **Grey ("data not loaded")**: one side has no data.

## 9. Exceptions

**When one is raised.** Each unit that needs action becomes an exception carrying:
- stream, reason, amount (document currency and USD) and age
- the **owner side**: the company that must act, for example the buyer for NOT_BOOKED_BY_BUYER or the seller for NOT_IN_SELLER_BOOKS
- a **suggested journal entry** for that reason

The default owner is the exception owner set in the responsibility matrix.

**Workflow.**
- Open → In progress → Proposed (needs a journal entry; the suggested one is pre-filled) → Resolved.
- **Accepted** can be set only by the Group IC Controller.
- Specialists can act only on pairs that include their own company. Viewers are read-only.
- Every change and comment is written to the audit log.

**Carry-over.** State survives re-runs through the fingerprint `stream | reason | sorted record IDs`.

## 10. Reason codes

| Code | Label |
|---|---|
| MATCHED_EXACT | Matched – exact reference |
| MATCHED_REF_FORMAT | Matched – reference format |
| MATCHED_REF_IN_TEXT | Matched – number in text |
| MATCHED_REF_IN_ASSIGNMENT | Matched – number in assignment |
| MATCHED_PO_REFERENCE | Matched – PO reference |
| MATCHED_REF_TYPO | Matched – reference typo |
| MATCHED_AMOUNT_DATE | Matched – amount & date |
| AMT_ROUNDING | Amount – rounding |
| AMT_TRANSPOSITION | Amount – transposed digits |
| AMT_PRICE_DISPUTE | Amount – price dispute |
| AMT_OTHER | Amount – other difference |
| CONSOLIDATED_POSTING | Consolidated posting |
| SHORT_IN_CONSOLIDATION | Short booked in consolidation |
| SPLIT_POSTING | Split posting |
| DUPLICATE_POSTING | Duplicate posting |
| WRONG_CURRENCY | Wrong currency |
| WRONG_TRADING_PARTNER | Wrong trading partner |
| NON_IC_VENDOR | Third-party look-alike vendor |
| NO_TRADING_PARTNER | No trading partner |
| TIMING_CUTOFF | Timing – after cut-off |
| CN_NOT_BOOKED | Credit note not booked |
| NOT_BOOKED_BY_BUYER | Not booked by buyer |
| NOT_BOOKED | Not booked (recharges) |
| NOT_IN_SELLER_BOOKS | Not in seller books |
| CASH_MATCHED | Cash matched |
| CASH_IN_TRANSIT | Cash in transit |
| UNAPPLIED_CASH | Unapplied cash / on account |
| OVERPAYMENT | Overpayment |
| SHORT_PAYMENT | Short payment |
| WHT_CERT_AWAITED | WHT – certificate awaited |
| LOAN_MATCHED | Loan agrees |
| LOAN_REPAYMENT_IN_TRANSIT | Loan repayment in transit |
| LOAN_DRAWDOWN_TIMING | Drawdown date timing |
| DAY_COUNT_BASIS_DIFFERENCE | Day-count basis |
| RATE_RESET_NOT_APPLIED | Rate reset not applied |
| ACCRUAL_MISSING | Accrual missing |
| INTEREST_ON_REPAID_PRINCIPAL | Interest on repaid principal |
| INTEREST_WHT | WHT on interest |
| MATCHED / REF_FORMAT / REF_IN_TEXT / REF_MISSING | Recharge matched (by how the number was found) |
| NETTED_POSTING | Netted posting |
| SIGN_REVERSED | Sign reversed |
| AMOUNT_DIFF | Amount difference |
| SETTLEMENT | Settlement |
| FX_VALUATION | FX valuation (LC only) |
| FX_ROUNDING | FX translation rounding |
| UNCLASSIFIED | Unexplained (none on the seed data) |

## 11. Accuracy (section 12)

`npm run accuracy`, `tests/accuracy.test.ts` and the Accuracy page all score a run against the answer key.

| Measure | Result | Target |
|---|---|---|
| Overall | 1461 / 1464 = 99.8% | ≥ 95% |
| EXACT, REF_FORMAT, REF_IN_TEXT | 100% | 100% |
| Consolidated membership | 98.94% | 100% |
| Cash, loans, recharges | 100% | – |
| Unexplained | 0 | 0 |

Consolidated membership misses its 100% target by two documents, which are arithmetically ambiguous; see the README's known limitations.
