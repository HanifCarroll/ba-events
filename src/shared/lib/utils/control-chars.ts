/**
 * ASCII control-character helpers implemented without control-character regexes.
 */

export function isControlCharCode(code: number): boolean {
  return (code >= 0x00 && code <= 0x1f) || code === 0x7f;
}

export function isNonWhitespaceControlCharCode(code: number): boolean {
  return (
    (code >= 0x00 && code <= 0x08) ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    code === 0x7f
  );
}

export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (isControlCharCode(value.codePointAt(i) ?? 0)) return true;
  }
  return false;
}

export function hasControlOrNewline(value: string): boolean {
  // \r (0x0d) and \n (0x0a) are both inside 0x00..0x1f.
  return hasControlChar(value);
}

export function stripControlChars(value: string, replacement = ""): string {
  let out = "";
  let changed = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.codePointAt(i) ?? 0;
    if (isControlCharCode(code)) {
      out += replacement;
      changed = true;
    } else {
      out += value[i];
    }
  }
  return changed ? out : value;
}

export function stripNonWhitespaceControlChars(
  value: string,
  replacement = " "
): string {
  let out = "";
  let changed = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.codePointAt(i) ?? 0;
    if (isNonWhitespaceControlCharCode(code)) {
      out += replacement;
      changed = true;
    } else {
      out += value[i];
    }
  }
  return changed ? out : value;
}
