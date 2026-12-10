#!/usr/bin/python3 -I
"""Format BA Eventos intake fixes into a concise, plain-English Slack alert."""
import argparse
from collections import defaultdict
import re
import sys
from urllib.parse import urlsplit

UUID_RE = re.compile(r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.I)
URL_RE = re.compile(r"https?://[^\s<>|\"'\]\)]+", re.I)
LEADING_BULLET_RE = re.compile(r"^\s*(?:[-*•]\s*)+")
FIX_PREFIX_RE = re.compile(r"^FIX:\s*", re.I)
HANDLE_RE = re.compile(r"@([A-Za-z0-9._]+)")
COLLECT_SOURCE_RE = re.compile(r"\bcollect\s+source\s+([A-Za-z0-9._]+)\b", re.I)
HTTP_STATUS_RE = re.compile(r"\b(?:browser\s+HTTP|HTTP|answers)\s+(\d{3})\b", re.I)

WORD_NUMBERS = {
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}

HOST_LABELS = {
    "alternativateatral.com": "Alternativa Teatral",
    "latangente.com.ar": "La Tangente",
    "culturalthames.com.ar": "Cultural Thames",
    "caff.ar": "CAFF",
    "cckonex.org": "Konex",
    "cc25.org": "CC 25 de Mayo",
    "alianzafrancesa.org.ar": "Alianza Francesa",
    "passline.com": "Passline",
    "entradaweb.com.ar": "EntradaWeb",
    "etickets.com.ar": "eTickets",
    "bellasartes.gob.ar": "Bellas Artes",
    "bargoglio.com.ar": "Bargoglio",
    "galeriabustamante.com": "Galeria Bustamante",
    "galeriabustamanteshows.fanz.com.ar": "Galeria Bustamante",
}

CATEGORY_ORDER = (
    "pages",
    "duplicates",
    "evidence",
    "venues",
    "accounts",
    "tools",
)


def parse_blocked_count(line: str) -> tuple[int, bool]:
    """Return (known_blocked_events, has_unknown_count) from one fix line."""
    lower = line.lower()
    if re.search(r"\b(?:affected event count|events blocked)\s*[:.]?\s*unknown\b", lower):
        return 0, True

    m = re.search(r"\bblocks\s+(\d+)\b", lower)
    if m:
        return int(m.group(1)), False

    m = re.search(r"\bblocks\s+(one|two|three|four|five|six|seven|eight|nine|ten)\b", lower)
    if m:
        return WORD_NUMBERS[m.group(1)], False

    m = re.search(r"\bevents?\s+blocked\s*:\s*(\d+)\b", lower)
    if m:
        return int(m.group(1)), False

    m = re.search(r"\b(\d+)\s+events?\s+blocked\b", lower)
    if m:
        return int(m.group(1)), False

    return 0, False


def clean_host_label(url: str) -> str:
    """Map a URL to a human-readable site or venue label without exposing the URL."""
    host = (urlsplit(url).hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    if not host:
        return ""
    for suffix, label in HOST_LABELS.items():
        if host == suffix or host.endswith("." + suffix):
            return label
    parts = [p for p in host.split(".") if p not in ("com", "org", "net", "ar", "gob", "edu", "tickets", "publico", "entradas")]
    stem = parts[0] if parts else host.split(".")[0]
    return stem.replace("-", " ").title()


def strip_ids_and_urls(text: str) -> str:
    """Remove UUIDs, raw URLs, and noisy CLI prefixes from text."""
    text = UUID_RE.sub("", text)
    text = URL_RE.sub("", text)
    text = re.sub(r"\s{2,}", " ", text).strip(" ,;:-")
    return text


def truncate(text: str, limit: int = 140) -> str:
    """Truncate cleanly at a word boundary within limit characters."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return (cut or text[: limit - 1]) + "…"


def classify_fix(line: str) -> str:
    """Classify one fix line into one of the six plain-English categories."""
    lower = line.lower()
    if any(k in lower for k in (
        "collect coverage", "collect source", "not_found", "profile does not exist",
        "uncovered", "at_ceiling", "restricted profile",
    )):
        return "accounts"
    if any(k in lower for k in (
        "possible catalog duplicate", "duplicate rule", "unlink",
    )) or re.search(r"\bcommit\s+linked\b", lower):
        return "duplicates"
    if any(k in lower for k in (
        "official_page", "official page", "ticket page", "ticket host",
        "ticket seller", "browser http", "answers 530", "fanz",
    )) or HTTP_STATUS_RE.search(line):
        return "pages"
    if any(k in lower for k in (
        "start time must appear", "door time must appear", "must quote",
        "cited excerpt", "performers:",
    )):
        return "evidence"
    if (
        lower.startswith(("venue ", "lookup "))
        or "lookup/" in lower
        or any(k in lower for k in (
            "different numbered address", "geocoder", "geocodes outside",
            "barrio", "possible alias", "ambiguous",
        ))
    ):
        return "venues"
    return "tools"


def extract_page_target(line: str) -> str:
    """Return a clean venue or site name for a ticket/official-page fix."""
    m = re.search(r"\bfor\s+([A-ZÁÉÍÓÚÑÜ][A-Za-zÁÉÍÓÚÑÜáéíóúñü0-9 .&'-]{2,40}?)(?:\s+[0-9a-f]{8}-|\s*:|\s*$)", line)
    if m:
        candidate = m.group(1).strip()
        if not candidate.lower().startswith(("http", "the ", "a ", "its ")):
            return candidate

    urls = URL_RE.findall(line)
    for url in urls:
        label = clean_host_label(url)
        if label:
            return label

    m2 = re.search(r"\bpreview\s+(?:official_page\s+for\s+)?([A-ZÁÉÍÓÚÑÜ][A-Za-zÁÉÍÓÚÑÜáéíóúñü0-9 .&'-]{2,40}?)(?:\s+[0-9a-f]{8}-|\s*:)", line)
    if m2:
        return m2.group(1).strip()

    return "other pages"


def extract_venue_name(line: str) -> str:
    """Return a clean venue name for a venue-data fix."""
    cleaned = strip_ids_and_urls(line)
    m = re.match(
        r"^(?:barrio\s+of\s+venue\s+|venue\s+(?:for\s+)?|lookup(?:/preview)?\s+)(.+?)(?:\s*/\s*preview|\s+and\s+preview|\s+[0-9a-f]{6,}|\s*:|\s*\(|\s+returned\b|\s+is\b|\s+at\b|\s+rejects\b|,)",
        cleaned,
        re.I,
    )
    if m:
        name = m.group(1).strip(" ,;:-()")
        if name and not re.fullmatch(r"[0-9a-f-]+", name, re.I):
            return name
    m2 = re.search(r"\brejects\s+([A-ZÁÉÍÓÚÑÜ][^:;\"]{2,35}?)\s+with\b", cleaned)
    if m2:
        return m2.group(1).strip()
    return ""


def sanitize_single_item(line: str, category: str) -> str:
    """Render one fix concisely in plain English without UUIDs, URLs, or CLI prefixes."""
    if category == "pages":
        target = extract_page_target(line)
        http_m = HTTP_STATUS_RE.search(line)
        lower = line.lower()
        if http_m:
            reason = f"page blocked (HTTP {http_m.group(1)})"
        elif "does not name" in lower:
            reason = "ticket page missing show name"
        elif "unauthorized" in lower or "must be on the venue" in lower:
            reason = "ticket host not yet authorized"
        elif "fanz" in lower or "midnight" in lower:
            reason = "midnight-crossing date check failed"
        else:
            reason = "official page check failed"
        return truncate(f"{target} — {reason}")

    if category == "accounts":
        handles = [f"@{h}" for h in HANDLE_RE.findall(line)]
        if not handles:
            m = COLLECT_SOURCE_RE.search(line)
            if m:
                handles = [f"@{m.group(1)}"]
        lower = line.lower()
        if "not_found" in lower or "profile does not exist" in lower:
            who = ", ".join(handles[:3]) if handles else "an account"
            return truncate(f"{who} not found on Instagram")
        if "uncovered" in lower:
            if handles:
                return truncate(f"{len(handles)} account(s) uncovered and awaiting next poll")
            return "uncovered accounts awaiting next poll"
        return truncate("Instagram source coverage check")

    if category == "venues":
        name = extract_venue_name(line)
        lower = line.lower()
        if "different numbered address" in lower:
            detail = "stored address needs correction"
        elif "geocod" in lower:
            detail = "address could not be confirmed by geocoder"
        elif "barrio" in lower:
            detail = "barrio correction needed"
        elif "ambiguous" in lower or "alias" in lower:
            detail = "ambiguous venue match needs review"
        else:
            detail = "venue record needs correction"
        return truncate(f"{name} ({detail})" if name else detail.capitalize())

    if category == "duplicates":
        lower = line.lower()
        if "unlink" in lower or "linked" in lower:
            return "linked evidence needs separating between two shows"
        return "distinct event levels/dates flagged as possible duplicates"

    if category == "evidence":
        lower = line.lower()
        if "start time" in lower or "door time" in lower:
            return "time matching on flyer/caption excerpt"
        if "performers" in lower:
            return "stylized performer quote matching"
        return "caption/flyer excerpt check"

    # tools / catch-all
    cleaned = strip_ids_and_urls(line)
    cleaned = re.sub(r"^(?:preview|commit|collect|venue|lookup|bun run instagram:intake)\s+", "", cleaned, flags=re.I)
    cleaned = re.sub(r"\b(?:Blocks|Events blocked)\b.*$", "", cleaned, flags=re.I).strip(" .;:-")
    return truncate(cleaned or "intake tool error needs follow-up")


def summarize_group(category: str, items: list[tuple[str, int, bool]]) -> str:
    """Format one category bucket into a single plain-English bullet line."""
    count = len(items)
    blocked = sum(b for _, b, _ in items)
    unknown = any(u for _, _, u in items)
    blocked_part = f", {blocked}{'+' if unknown else ''} event{'s' if blocked != 1 or unknown else ''} held" if blocked > 0 else ""

    if category == "pages":
        by_target: dict[str, int] = defaultdict(int)
        for line, b, _ in items:
            by_target[extract_page_target(line)] += b
        if count == 1:
            detail = sanitize_single_item(items[0][0], "pages")
        else:
            ranked = sorted(by_target.items(), key=lambda kv: (-kv[1], kv[0].lower()))
            shown = [f"{name} ({b})" if b > 0 else name for name, b in ranked[:4]]
            rest = len(ranked) - len(shown)
            if rest > 0:
                shown.append(f"{rest} other{'s' if rest != 1 else ''}")
            detail = ", ".join(shown)
        return truncate(f"• *Ticket & venue pages ({count}{blocked_part}):* {detail}.", 180)

    if category == "accounts":
        dead: list[str] = []
        uncovered = 0
        other = 0
        for line, _, _ in items:
            lower = line.lower()
            handles = [f"@{h}" for h in HANDLE_RE.findall(line)]
            if not handles:
                m = COLLECT_SOURCE_RE.search(line)
                if m:
                    handles = [f"@{m.group(1)}"]
            if "not_found" in lower or "profile does not exist" in lower:
                dead.extend(handles or ["unknown account"])
            elif "uncovered" in lower:
                uncovered += len(handles) if handles else 1
            else:
                other += 1
        parts = []
        if dead:
            dead_str = ", ".join(dead[:3]) + (f" (+{len(dead) - 3})" if len(dead) > 3 else "")
            parts.append(f"{dead_str} not found")
        if uncovered:
            parts.append(f"{uncovered} account{'s' if uncovered != 1 else ''} awaiting next poll")
        if other:
            parts.append(f"{other} other coverage issue{'s' if other != 1 else ''}")
        detail = "; ".join(parts) or "coverage follow-up needed"
        return truncate(f"• *Instagram accounts ({count}{blocked_part}):* {detail}.", 180)

    if category == "duplicates":
        if count == 1:
            detail = sanitize_single_item(items[0][0], "duplicates")
        else:
            detail = "evidence unlinking and duplicate-match rules"
        return truncate(f"• *Duplicate & link checks ({count}{blocked_part}):* {detail}.", 180)

    if category == "evidence":
        if count == 1:
            detail = sanitize_single_item(items[0][0], "evidence")
        else:
            detail = "time and credit quote matching on flyer/caption excerpts"
        return truncate(f"• *Post & time checks ({count}{blocked_part}):* {detail}.", 180)

    if category == "venues":
        names = []
        for line, _, _ in items:
            n = extract_venue_name(line)
            if n and n not in names:
                names.append(n)
        if count == 1:
            detail = sanitize_single_item(items[0][0], "venues")
        elif names:
            shown = ", ".join(names[:3])
            rest = len(names) - min(3, len(names))
            detail = f"{shown}" + (f" and {rest} more" if rest else "") + " address/alias updates"
        else:
            detail = "venue address or alias corrections"
        return truncate(f"• *Venue data ({count}{blocked_part}):* {detail}.", 180)

    # tools
    if count == 1:
        detail = sanitize_single_item(items[0][0], "tools")
    else:
        detail = "intake collection or CLI issues"
    return truncate(f"• *Collection & tools ({count}{blocked_part}):* {detail}.", 180)


def format_fixes(raw_lines: list[str], display_path: str) -> str:
    """Format raw fix lines into a concise, plain-English Slack alert."""
    cleaned = []
    for raw in raw_lines:
        line = FIX_PREFIX_RE.sub("", LEADING_BULLET_RE.sub("", raw.strip())).strip()
        if line:
            cleaned.append(line)

    total = len(cleaned)
    if total == 0:
        return ""

    groups: dict[str, list[tuple[str, int, bool]]] = defaultdict(list)
    total_blocked = 0
    any_unknown = False
    for line in cleaned:
        blocked, unknown = parse_blocked_count(line)
        total_blocked += blocked
        any_unknown = any_unknown or unknown
        groups[classify_fix(line)].append((line, blocked, unknown))

    heading = "1 fix" if total == 1 else f"{total} fixes"
    held_suffix = ""
    if total_blocked > 0:
        plus = "+" if any_unknown else ""
        noun = "event" if total_blocked == 1 and not any_unknown else "events"
        held_suffix = f" ({total_blocked}{plus} {noun} held)"

    header = f"⚠️ *BA Eventos intake queued {heading} for Hermes*{held_suffix}. {{triage}}"

    active = [(cat, groups[cat]) for cat in CATEGORY_ORDER if groups.get(cat)]
    if len(active) <= 5:
        bullets = [summarize_group(cat, items) for cat, items in active]
    else:
        # Keep the 4 largest groups and combine the remaining 2 into one bullet (<= 5 bullets total).
        ranked = sorted(active, key=lambda pair: (-sum(b for _, b, _ in pair[1]), -len(pair[1]), CATEGORY_ORDER.index(pair[0])))
        top = ranked[:4]
        rest = ranked[4:]
        bullets = [summarize_group(cat, items) for cat, items in top]
        rest_count = sum(len(items) for _, items in rest)
        rest_blocked = sum(b for _, items in rest for _, b, _ in items)
        rest_unknown = any(u for _, items in rest for _, _, u in items)
        held_part = f", {rest_blocked}{'+' if rest_unknown else ''} event{'s' if rest_blocked != 1 or rest_unknown else ''} held" if rest_blocked > 0 else ""
        bullets.append(f"• *Other fixes ({rest_count}{held_part}):* smaller tool or coverage checks.")

    footer = f"Fixes file: {display_path} on the Pro"
    out = "\n".join([header, *bullets, footer])
    # Final defense: ensure no UUID or URL ever leaks into the formatted output.
    out = UUID_RE.sub("", out)
    out = URL_RE.sub("", out)
    return re.sub(r" {2,}", " ", out)


def main() -> int:
    parser = argparse.ArgumentParser(description="Format BA Eventos intake fixes for Slack.")
    parser.add_argument("fixes_file", help="Path to the fixes file")
    parser.add_argument("--fixes-path", help="Display path shown in the footer (defaults to fixes_file)")
    args = parser.parse_args()

    with open(args.fixes_file, encoding="utf-8") as f:
        lines = f.read().splitlines()

    formatted = format_fixes(lines, args.fixes_path or args.fixes_file)
    if not formatted:
        return 1
    sys.stdout.write(formatted + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
