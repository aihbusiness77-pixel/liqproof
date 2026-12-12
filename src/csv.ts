/**
 * csv.ts — one parser for the published dataset, used by every reader.
 *
 * WHY THIS FILE EXISTS
 *
 * MEASURED DEFECT D11, found on 2026-12-09.
 *
 * The published dataset grew from ten columns to twelve (`impersonates` and
 * `measured_at` were added at the end). Three readers parsed it:
 *
 *   • `src/dashboard.ts` read it by HEADER NAME — correct;
 *   • `src/published.ts` read it by POSITION — it happened to survive,
 *     because the two new columns were appended at the end;
 *   • `src/mcp.ts` checked `parts.length !== 10` — so it rejected EVERY row
 *     of the committed file.
 *
 * The consequence was not a crash. It was a hosted server that reported
 * `total: 0, fake: 0` and `findings: []` while the dataset it was serving
 * held sixty-six rows, five of them accusatory. A tool that answers "there
 * is nothing here" when there is something is worse than a tool that fails.
 *
 * THE RULE
 *
 * There is ONE parser, and it reads by header name. A reader that counts
 * columns is a reader that breaks the next time a column is added. A reader
 * that looks up a name cannot break that way.
 *
 * The column ORDER is still part of the file's contract — it is written by
 * `buildCsv` in `src/dashboard.ts` and readers that compare files byte for
 * byte depend on it — but no READER may depend on it.
 *
 * UNITS
 *
 * The published CSV stores `self_denominated_pct` as a PERCENTAGE (0..100),
 * because that is what a spreadsheet expects. Every other part of the code
 * treats the same quantity as a FRACTION (0..1). The conversion happens
 * here, once, so that a row read from the CSV is indistinguishable from a
 * row read from the store. Getting this wrong is D13: a published receipt
 * rendered "9999.998%" and its flag thresholds fired on a value 100 times
 * too large.
 */

/** The columns of the published dataset, in the order they are written. */
export const CSV_HEADER = [
  'mint',
  'symbol',
  'verdict',
  'claimed_usd',
  'deposited_usd',
  'coverage',
  'self_denominated_pct',
  'price_impact',
  'first_seen_iso',
  'last_seen_iso',
  // The eleventh column, appended on purpose: every reader of the older
  // file parses the ten columns before it by position, and a new column at
  // the end cannot move a field out from under them.
  'impersonates',
  // ... and this one after it, for the same reason. `measured_at` says when
  // the row was read, which is the first question anybody asks about a
  // number from a moving market.
  'measured_at',
] as const;

/** One row of the COMMITTED published dataset, as read back from the CSV. */
export interface PublishedCsvRow {
  mint: string;
  symbol: string;
  verdict: string;
  /** The claim. A row without a valid claim is not a measurement and is skipped. */
  claimedUsd: number;
  /** The deposit. A row without a valid deposit is not a measurement and is skipped. */
  depositedUsd: number;
  /** deposited / claimed. A row without a valid coverage is skipped. */
  coverage: number;
  /** A FRACTION (0..1), even though the CSV column is a percentage. */
  selfDenominatedPct: number;
  /** The quote API's impact field. It is optional: a failed quote reported none. */
  priceImpact: number | null;
  firstSeenIso: string;
  lastSeenIso: string;
  impersonates: string;
  impersonatesMint: string;
  measuredAt: string;
}

/**
 * Split one CSV line, honouring RFC 4180 quoting.
 *
 * A field may contain a comma if it is wrapped in double quotes, and a
 * doubled quote inside a quoted field is one literal quote.
 */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ',') {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** Parse a number, or null when the field is empty or not a number. */
function numOrNull(s: string): number | null {
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Split a CSV text into RECORDS, respecting quoted newlines.
 *
 * MEASURED DEFECT, found by the 2026-12-12 adversarial review: the parser
 * split the whole file on newlines FIRST and only then unquoted each line.
 * A field containing a newline - a token's on-chain symbol is
 * attacker-controlled text and can contain one - was therefore written
 * correctly by the writer (quoted) and read back as TWO rows, the second of
 * them forged from the tail of the symbol. A token creator could inject or
 * clear arbitrary published rows, which the hosted server then serves.
 *
 * A newline inside quotes is content; a newline outside quotes ends a
 * record. That is the whole rule, and it is the rule RFC 4180 states.
 */
export function splitCsvRecords(text: string): string[] {
  const records: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      // A doubled quote inside a quoted field is an escaped quote.
      if (inQuotes && text[i + 1] === '"') {
        cur += '""';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      cur += ch;
      continue;
    }
    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      // Consume CRLF as one terminator.
      if (ch === '\r' && text[i + 1] === '\n') i++;
      records.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur !== '') {
    if (inQuotes) {
      // The text ended inside a quote. That record is broken, but one broken
      // record must not swallow every record after it - MEASURED DEFECT,
      // found by the second 2026-12-12 adversarial review: a truncated fetch
      // merged the whole tail into one row and the rows were silently lost.
      // Splitting the tail on newlines recovers the complete-looking lines;
      // the row parser still skips the malformed ones and COUNTS them.
      records.push(...cur.split(/\r?\n/));
    } else {
      records.push(cur);
    }
  }
  // A blank line is not a record, exactly as before.
  return records.filter((r) => r.trim().length > 0);
}

/**
 * Parse the published CSV back into rows.
 *
 * It accepts BOTH the ten-column snapshot and the twelve-column one, so a
 * reader who has the older file still gets a usable answer. A malformed row
 * is skipped and counted, never guessed at.
 *
 * The row count is what a reader checks first, so the count of skipped rows
 * is returned next to it: a reader that silently drops half the file and
 * reports a smaller number is lying by omission.
 */
export function parsePublishedCsv(csv: string): { rows: PublishedCsvRow[]; skipped: number } {
  const lines = splitCsvRecords(csv);
  const rows: PublishedCsvRow[] = [];
  let skipped = 0;
  if (lines.length === 0) return { rows, skipped };

  const header = splitCsvLine(lines[0]!).map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const has = (name: string) => idx(name) >= 0;

  for (let i = 1; i < lines.length; i++) {
    const parts = splitCsvLine(lines[i]!);
    const mint = (parts[idx('mint')] ?? '').trim();
    if (!mint) {
      skipped++;
      continue;
    }
    const at = (name: string) => {
      const i2 = idx(name);
      return i2 >= 0 && i2 < parts.length ? parts[i2]!.trim() : '';
    };

    /**
     * A measurement row is ALL OR NOTHING.
     *
     * The old parser turned a missing or malformed money field into zero.
     * That was not a neutral fallback: zero means "the pool holds no money",
     * so a corrupt `deposited_usd` cell could turn a funded pool into an
     * empty one, and a corrupt `claimed_usd` cell could turn a real claim
     * into no claim at all. The dashboard rendered the missing value as an
     * em dash, while the hosted receipt rendered it as zero - two public
     * surfaces disagreeing about the same committed row.
     *
     * So the required measurement fields are parsed and checked BEFORE the
     * row is admitted. A row with an invalid claim, deposit, coverage or
     * self-denominated share is skipped and counted. It is never repaired,
     * never rounded and never guessed.
     */
    const claimedUsd = numOrNull(at('claimed_usd'));
    const depositedUsd = numOrNull(at('deposited_usd'));
    const coverage = numOrNull(at('coverage'));
    const selfRaw = numOrNull(at('self_denominated_pct'));

    if (
      claimedUsd === null ||
      depositedUsd === null ||
      coverage === null ||
      selfRaw === null ||
      claimedUsd < 0 ||
      depositedUsd < 0 ||
      coverage < 0 ||
      selfRaw < 0 ||
      selfRaw > 100
    ) {
      skipped++;
      continue;
    }

    // The impact field is OPTIONAL, because a failed quote reports none. If
    // the cell is present, though, it must be a number in the field's own
    // range; a corrupt value is not the same fact as an absent value.
    const impactRaw = at('price_impact');
    const priceImpact = numOrNull(impactRaw);
    if (
      (impactRaw !== '' && priceImpact === null) ||
      (priceImpact !== null && (priceImpact < 0 || priceImpact > 1))
    ) {
      skipped++;
      continue;
    }

    /**
     * The coverage must BE the coverage.
     *
     * MEASURED DEFECT, found by the second 2026-12-12 adversarial review:
     * the parser checked that the three money cells were numbers, but not
     * that they agreed with each other. A row that claimed $100, deposited
     * $0 and reported 999 was admitted, and the receipt printed it as
     * "coverage 99900%". A row is ONE measurement seen three ways: the
     * claim, the deposit and the ratio between them. When they contradict
     * each other the row is broken, and a broken row is skipped and
     * counted, never repaired.
     *
     * The tolerance is relative - a tenth of a percent - so a publisher
     * that rounds the ratio is still admitted and a publisher that reports
     * a DIFFERENT ratio is not.
     */
    if (claimedUsd > 0) {
      const expected = depositedUsd / claimedUsd;
      const tolerance = Math.max(1e-12, Math.abs(expected) * 1e-3);
      if (Math.abs(coverage - expected) > tolerance) {
        skipped++;
        continue;
      }
    } else if (depositedUsd !== 0 || coverage !== 0) {
      // A claim of zero has no ratio: the deposit has to be zero too.
      skipped++;
      continue;
    }

    rows.push({
      mint,
      symbol: at('symbol'),
      verdict: at('verdict') || 'UNKNOWN',
      claimedUsd,
      depositedUsd,
      coverage,
      // The CSV carries a PERCENTAGE; the row carries the fraction.
      selfDenominatedPct: selfRaw / 100,
      priceImpact,
      firstSeenIso: at('first_seen_iso'),
      lastSeenIso: at('last_seen_iso'),
      impersonates: at('impersonates'),
      impersonatesMint: '',
      // `measured_at` is the last column of the twelve-column file. When it
      // is absent - the older ten-column snapshot - the measurement time is
      // the last time the row was seen, which is the same fact.
      measuredAt: has('measured_at') ? at('measured_at') : at('last_seen_iso'),
    });
  }
  return { rows, skipped };
}
