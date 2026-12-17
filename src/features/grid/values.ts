/** Text of a cell for copying and showing. */
export const cellText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** A number as an integer and a count of decimals, so sums of money and big integers stay exact. */
interface Decimal {
  n: bigint;
  scale: number;
}

function toDecimal(v: unknown): Decimal | null {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  const m = /^(-?)(\d{1,1000})(?:\.(\d{1,1000}))?(?:[eE]([+-]?\d{1,3}))?$/.exec(String(v).trim());
  if (!m) return null;
  let scale = (m[3]?.length ?? 0) - Number(m[4] ?? 0);
  let n = BigInt(`${m[1]}${m[2]}${m[3] ?? ''}`);
  if (scale < 0) {
    n *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { n, scale };
}

const rescale = (d: Decimal, scale: number) => d.n * 10n ** BigInt(scale - d.scale);

function format({ n, scale }: Decimal): string {
  const digits = (n < 0n ? -n : n).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  return `${n < 0n ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export interface Summary {
  cells: number;
  nulls: number;
  /** Present only when every non-null cell is a number. */
  numbers?: { sum: string; avg: string; min: string; max: string };
}

const AVG_EXTRA_DECIMALS = 6;

export function summarize(values: unknown[]): Summary {
  const filled = values.filter((v) => v !== null && v !== undefined);
  const out: Summary = { cells: values.length, nulls: values.length - filled.length };
  const decimals = filled.map(toDecimal);
  if (filled.length === 0 || decimals.some((d) => d === null)) return out;
  const all = decimals as Decimal[];
  const scale = all.reduce((max, d) => Math.max(max, d.scale), 0);
  const scaled = all.map((d) => rescale(d, scale));
  const sum = scaled.reduce((a, b) => a + b, 0n);
  const count = BigInt(scaled.length);
  const exact = sum * 10n ** BigInt(AVG_EXTRA_DECIMALS);
  const half = (exact < 0n ? -count : count) / 2n;
  out.numbers = {
    sum: format({ n: sum, scale }),
    avg: format({ n: (exact + half) / count, scale: scale + AVG_EXTRA_DECIMALS }),
    min: format({ n: scaled.reduce((a, b) => (b < a ? b : a)), scale }),
    max: format({ n: scaled.reduce((a, b) => (b > a ? b : a)), scale }),
  };
  return out;
}

/** Sort order of a result column: numbers by value, everything else as text, NULL last. */
export function compareCells(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull || bNull) return Number(aNull) - Number(bNull);
  const x = toDecimal(a);
  const y = toDecimal(b);
  if (x && y) {
    const scale = Math.max(x.scale, y.scale);
    const d = rescale(x, scale) - rescale(y, scale);
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  }
  return cellText(a).localeCompare(cellText(b), undefined, { numeric: true });
}

/**
 * Indents JSON without parsing its values into JavaScript numbers, which would round big ones.
 * The text must already be valid JSON.
 */
function indentJson(text: string): string {
  let out = '';
  let depth = 0;
  const line = () => `\n${'  '.repeat(depth)}`;
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g)) {
    if (token === '{' || token === '[') {
      depth++;
      out += token + line();
    } else if (token === '}' || token === ']') {
      depth--;
      // An empty object or array stays on one line.
      out = /[{[]\n *$/.test(out) ? out.trimEnd() + token : out + line() + token;
    } else if (token === ',') out += token + line();
    else if (token === ':') out += ': ';
    else out += token;
  }
  return out;
}

/** What the value panel shows: JSON indented, anything else as it is. */
export function prettyValue(v: unknown): { text: string; json: boolean } {
  if (typeof v === 'object' && v !== null) return { text: JSON.stringify(v, null, 2), json: true };
  const text = cellText(v);
  if (/^\s*[{[]/.test(text)) {
    try {
      JSON.parse(text);
      return { text: indentJson(text), json: true };
    } catch {
      // not JSON
    }
  }
  return { text, json: false };
}
