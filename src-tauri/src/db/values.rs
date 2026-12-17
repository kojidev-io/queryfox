//! Turning database values into something compact and exact for the grid.

use serde_json::Value;

const MAX_CELL_CHARS: usize = 65_536;
const MAX_BINARY_BYTES: usize = 256;
/// Beyond this a JavaScript number is no longer exact.
const MAX_SAFE: u64 = 1 << 53;

pub fn text(s: &str) -> Value {
    match s.char_indices().nth(MAX_CELL_CHARS) {
        Some((end, _)) => format!("{}… [truncated]", &s[..end]).into(),
        None => s.into(),
    }
}

pub fn integer(v: i64) -> Value {
    if v.unsigned_abs() <= MAX_SAFE { v.into() } else { v.to_string().into() }
}

pub fn unsigned(v: u64) -> Value {
    if v <= MAX_SAFE { v.into() } else { v.to_string().into() }
}

/// A finite number, or the database's own spelling ("NaN", "Infinity").
pub fn float(s: &str) -> Value {
    s.parse::<f64>().ok().and_then(serde_json::Number::from_f64).map_or_else(|| s.into(), Value::Number)
}

pub fn binary(bytes: &[u8]) -> Value {
    let hex: String = bytes.iter().take(MAX_BINARY_BYTES).map(|b| format!("{b:02x}")).collect();
    if bytes.len() > MAX_BINARY_BYTES { format!("\\x{hex}… [{} bytes]", bytes.len()).into() } else { format!("\\x{hex}").into() }
}

/// PostgreSQL already writes bytea as "\x0a1b…"; only the length needs bounding.
pub fn bytea_text(s: &str) -> Value {
    let shown = 2 + MAX_BINARY_BYTES * 2;
    match s.get(..shown) {
        Some(head) if s.len() > shown => format!("{head}… [{} bytes]", (s.len() - 2) / 2).into(),
        _ => s.into(),
    }
}

/// A decimal number as its significant digits and power of ten, so two spellings of one value match.
fn canonical(number: &str) -> (bool, String, i64) {
    let (negative, rest) = number.strip_prefix('-').map_or((false, number), |r| (true, r));
    let (mantissa, exponent) = rest.split_once(['e', 'E']).unwrap_or((rest, "0"));
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = format!("{whole}{fraction}");
    let digits = digits.trim_start_matches('0');
    let significant = digits.trim_end_matches('0');
    if significant.is_empty() {
        return (false, String::new(), 0);
    }
    let power = exponent.parse::<i64>().unwrap_or(i64::MAX / 2) - fraction.len() as i64 + (digits.len() - significant.len()) as i64;
    (negative, significant.to_owned(), power)
}

/// Would reading this JSON as JavaScript numbers change any of them?
fn loses_digits(json: &str) -> bool {
    let b = json.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'"' {
            i += 1;
            while i < b.len() && b[i] != b'"' {
                i += if b[i] == b'\\' { 2 } else { 1 };
            }
            i += 1;
        } else if b[i] == b'-' || b[i].is_ascii_digit() {
            let start = i;
            while i < b.len() && matches!(b[i], b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-') {
                i += 1;
            }
            let token = &json[start..i];
            match token.parse::<f64>() {
                Ok(n) if n.is_finite() && canonical(&n.to_string()) == canonical(token) => {}
                _ => return true,
            }
        } else {
            i += 1;
        }
    }
    false
}

/// A JSON column as a value, or as the database's own text when parsing would change a number.
pub fn json(s: &str) -> Value {
    if s.len() > MAX_CELL_CHARS || loses_digits(s) {
        return text(s);
    }
    serde_json::from_str(s).unwrap_or_else(|_| s.into())
}

/// Rough size of one row once serialised; good enough to bound a response.
pub fn row_bytes(row: &[Value]) -> usize {
    2 + row
        .iter()
        .map(|v| match v {
            Value::String(s) => s.len() + 3,
            Value::Array(_) | Value::Object(_) => v.to_string().len() + 1,
            _ => 8,
        })
        .sum::<usize>()
}

#[cfg(test)]
mod tests {
    use serde_json::json as j;

    use super::*;

    #[test]
    fn json_keeps_the_text_when_a_number_would_change() {
        assert_eq!(
            json(r#"{"a":1.50,"b":1234567890123456,"c":[1e3,0.0000000000000000]}"#),
            j!({"a":1.5,"b":1234567890123456u64,"c":[1000.0,0.0]})
        );
        assert_eq!(json(r#"{"id":"9007199254740993"}"#), j!({"id":"9007199254740993"}));
        for s in [r#"{"id":9007199254740993}"#, "[123456789012.345678901]", r#"{"x":1e400}"#, "-12345678901234567890"] {
            assert_eq!(json(s), j!(s), "{s}");
        }
    }

    #[test]
    fn big_integers_stay_exact() {
        assert_eq!(integer(42), j!(42));
        assert_eq!(integer(9_007_199_254_740_993), j!("9007199254740993"));
        assert_eq!(float("NaN"), j!("NaN"));
    }

    #[test]
    fn long_values_are_bounded() {
        assert!(text(&"é".repeat(70_000)).as_str().unwrap().ends_with("… [truncated]"));
        assert_eq!(binary(&[10, 255]), j!("\\x0aff"));
        assert!(bytea_text(&format!("\\x{}", "ab".repeat(300))).as_str().unwrap().ends_with("… [300 bytes]"));
    }
}
