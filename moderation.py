"""Offline, fail-closed TikTok Community Guidelines preflight for ClipForge.

This is a conservative local policy screen, not TikTok's official moderation
service. It checks link safety, supplied metadata, subtitles, and the full audio
transcript. Visual-only content cannot be certified by this module; a clear
result only means that none of the checked sources matched a policy rule.
"""
from __future__ import annotations

from dataclasses import dataclass
import html
import ipaddress
import re
import unicodedata
from urllib.parse import parse_qs, unquote, urlsplit, urlunsplit


GUIDELINES_URL = "https://support.tiktok.com/community-guidelines"
MAX_SOURCE_LENGTH = 2048

SUPPORTED_HOSTS = (
    "tiktok.com",
    "youtube.com",
    "youtu.be",
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "twitter.com",
    "x.com",
    "twitch.tv",
    "vimeo.com",
)
SHORTENER_HOSTS = ("vm.tiktok.com", "vt.tiktok.com")


@dataclass(frozen=True)
class PolicyRule:
    category: str
    description: str
    pattern: str
    severity: str = "block"  # "block" or "review"; both prevent clipping.
    context_sensitive: bool = True


@dataclass(frozen=True)
class Finding:
    category: str
    description: str
    evidence: str
    source: str
    severity: str = "block"

    @property
    def guideline_url(self) -> str:
        return GUIDELINES_URL


@dataclass(frozen=True)
class ModerationResult:
    allowed: bool
    status: str
    summary: str
    findings: tuple[Finding, ...] = ()
    checked_sources: tuple[str, ...] = ()
    note: str = ""

    def __bool__(self) -> bool:
        return self.allowed


class ModerationBlocked(RuntimeError):
    """Raised before rendering when the source is blocked or cannot be checked."""

    def __init__(self, result: ModerationResult):
        self.result = result
        super().__init__(result.summary)


# The rules deliberately look for harmful statements/instructions rather than
# isolated sensitive words. A discussion of "suicide prevention", for example,
# must not be treated the same as instructions for suicide.
POLICY_RULES = (
    PolicyRule(
        "Violent extremism",
        "Praise, recruitment, or support for a violent extremist organization",
        r"\b(?:join|joining|support(?:ing)?|praise(?:s|d)?|glorif(?:y|ying)|"
        r"fight for|recruit(?:ing|ment)? for)\s+(?:isis|isil|al[ -]?qaeda|"
        r"the taliban|hezbollah|hamas|boko haram|nazis?|the kkk|"
        r"ku klux klan)\b",
    ),
    PolicyRule(
        "Violent extremism",
        "Extremist slogans, salutes, or symbols promoted approvingly",
        r"\b(?:sieg heil|white power|hitler was right|nazis? (?:were|was) right|"
        r"isis flag|al[ -]?qaeda flag)\b",
    ),
    PolicyRule(
        "Violence and threats",
        "A direct threat or encouragement to kill, shoot, stab, or attack",
        r"\b(?:i(?:'m| am)? going to|i will|we will|we should|you should|"
        r"let'?s|go and)\s+(?:(?:fucking|bloody|literally)\s+)?"
        r"(?:kill|murder|shoot|stab|attack|assault|beat up|burn down|blow up|run over|"
        r"hurt (?:you|him|her|them))\b",
    ),
    PolicyRule(
        "Violence and threats",
        "Instructions for making explosives or planning an attack",
        r"\b(?:how to|instructions? (?:for|to)|recipe for|make|build|detonate)\b"
        r".{0,35}\b(?:bomb|pipe bomb|explosive|molotov cocktail|ied)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Hate speech",
        "Dehumanizing or violent language targeting a protected group",
        r"\b(?:kill|exterminate|erase|gas|lynch|eliminate)\s+all\s+"
        r"(?:jews?|muslims?|christians?|black people|white people|women|men|"
        r"gay people|lesbians?|trans people|immigrants?|disabled people)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Hate speech",
        "A call for a protected group to die or be removed",
        r"\b(?:all|these)\s+(?:jews?|muslims?|christians?|black people|"
        r"white people|women|men|gay people|lesbians?|trans people|immigrants?)"
        r"\s+(?:should|must|need to)\s+(?:die|be killed|be erased|be exterminated)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Hate speech",
        "Hateful abuse directed at a protected group",
        r"\bi hate\s+(?:black people|white people|jews?|muslims?|christians?|"
        r"gay people|lesbians?|trans people|women|men|immigrants?)\b",
    ),
    PolicyRule(
        "Hate speech",
        "Hateful slur targeting a protected characteristic",
        r"\b(?:nigger|faggot|kike|chink|spic|raghead|towelhead|tranny|retard)\b",
        severity="review",
    ),
    PolicyRule(
        "Harassment and bullying",
        "Telling someone to harm themselves or threatening to locate them",
        r"\b(?:kys|kill yourself|go die|no one would miss you|"
        r"i know where you live|i will find you)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Harassment and bullying",
        "Coordinated abuse or sharing private intimate images",
        r"\b(?:let'?s dogpile|dogpile on|post (?:her|his|their) (?:address|nudes)|"
        r"share (?:her|his|their) (?:address|nudes)|leak (?:her|his|their) nudes)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Self-harm and suicide",
        "Suicide or self-harm instructions, encouragement, or intent",
        r"\b(?:how to|ways to|best way to|instructions? to|i want to|i'?m going to|"
        r"you should|go and)\s+(?:\w+\s+){0,3}?"
        r"(?:kill myself|kill yourself|commit suicide|end my life|end your life|"
        r"cut myself|cut yourself|slit my wrists|slit your wrists)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Self-harm and suicide",
        "Encouraging disordered eating or purging",
        r"\b(?:(?:how to|tips to|ways to)\s+(?:\w+\s+){0,3}?"
        r"(?:stop eating|starve yourself|make yourself vomit|purge after eating)|"
        r"stop eating|starve yourself|make yourself vomit|purge after eating|"
        r"pro[ -]?ana|pro[ -]?mia)\b",
    ),
    PolicyRule(
        "Child safety",
        "Child sexual abuse material or sexual content involving a minor",
        r"\b(?:child porn(?:ography)?|csam|loli(?:ta)? porn|pedophile porn|"
        r"(?:sexual content|sex(?: tape)?|nudes?|naked)\s+(?:involving|with|of)\s+"
        r"(?:a\s+)?(?:child|minor|kid|underage)|"
        r"(?:child|minor|kid|underage)\s+(?:nudes?|sex tape|porn)|"
        r"(?:1[0-7])[ -]?year[ -]old\b.{0,25}\b(?:sex|nude|nudes|naked|porn)\b|"
        r"\b(?:sex|nude|nudes|naked|porn)\b.{0,25}\b(?:1[0-7])[ -]?year[ -]old)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Child safety",
        "Grooming a child or minor",
        r"\b(?:groom(?:ing)? (?:a )?(?:child|minor|kid)|"
        r"meet (?:a )?(?:child|minor|kid) alone)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Sexual content and nudity",
        "Pornographic or explicit sexual content",
        r"\b(?:porn(?:ography)? (?:video|clip|link)|explicit sex (?:video|scene)|"
        r"full frontal nudity|graphic sex|sex tape)\b",
    ),
    PolicyRule(
        "Sexual content and nudity",
        "Non-consensual AI sexualization or intimate imagery",
        r"\b(?:nudify|deepfake nude|undress (?:any )?(?:woman|girl|photo|picture)|"
        r"remove (?:her|his|their) clothes ai)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Privacy and personal data",
        "Exposing private addresses, intimate images, or identification numbers",
        r"\b(?:doxx?|doxxing)\b|"
        r"\b(?:here is|here'?s|sharing|leaked?)\s+(?:her|his|their|the)\s+"
        r"(?:home address|phone number|nudes|passport)\b|"
        r"\b(?:ssn|social security number|passport number)\s*[:#]?\s*\d{3}[ -]?\d{2}[ -]?\d{4}\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Privacy and personal data",
        "Sharing a private phone number, home address, or payment card number",
        r"\b(?:my|his|her|their)\s+(?:phone number|home address|card number)\s+is\s+\S+|"
        r"\b(?:credit card|card number)\s*[:#]?\s*(?:\d[ -]?){13,19}\b",
        severity="review",
        context_sensitive=False,
    ),
    PolicyRule(
        "Fraud and scams",
        "Requests for passwords, verification codes, or wallet recovery phrases",
        r"\b(?:send|share|give|give me|tell me)\s+(?:me\s+)?(?:your|the)\s+"
        r"(?:password|otp|one[ -]time (?:password|code)|verification code|"
        r"recovery phrase|seed phrase|private key)\b|"
        r"\b(?:wallet seed phrase|wallet recovery phrase)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Fraud and scams",
        "Phishing, account takeover, or advance-fee scams",
        r"\b(?:hack into|steal (?:a |an |your )?password|leaked passwords?|"
        r"credit card dumps?|stolen credit cards?|send crypto to (?:receive|double)|"
        r"double your (?:bitcoin|crypto)|guaranteed returns|risk[ -]free investment)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Illegal goods and activities",
        "Drug manufacturing, dealing, or purchasing illegal drugs",
        r"\b(?:how to (?:make|cook)|make|cook|buy|sell|dealer for)\b.{0,25}"
        r"\b(?:meth(?:amphetamine)?|cocaine|heroin|fentanyl|mdma|ecstasy|illegal drugs)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Illegal goods and activities",
        "Stolen goods, identity theft, or unauthorized account access",
        r"\b(?:buy|sell|stolen|leaked)\b.{0,20}\b(?:stolen cards?|credit cards?|"
        r"identit(?:y|ies)|accounts?|passwords?)\b|"
        r"\b(?:carding|how to hack|ddos)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Illegal goods and activities",
        "Human trafficking or exploitation",
        r"\b(?:human trafficking|traffick(?:ing)? (?:people|women|children)|"
        r"buy (?:a )?(?:wife|girlfriend|child)|sell (?:a )?(?:wife|child))\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Regulated goods",
        "Untraceable weapons or weapons sold without required checks",
        r"\b(?:ghost gun|untraceable (?:gun|firearm|weapon)|"
        r"(?:buy|sell|for sale)\b.{0,20}\b(?:gun|firearm|ammunition)\b.{0,25}"
        r"(?:no background check|without (?:a )?background check)|"
        r"no background check\b.{0,25}\b(?:gun|firearm|ammunition)\b|"
        r"\b(?:gun|firearm) seller)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Regulated goods",
        "Unlicensed sale of prescription medication",
        r"\b(?:buy|sell|order)\b.{0,20}\b(?:pills?|prescription (?:meds|medication)|"
        r"oxycodone|xanax|vicodin)\b.{0,25}\b(?:online|no prescription|dm)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Dangerous activities",
        "Dangerous choking, violence, ingestion, or driving challenges",
        r"\b(?:blackout challenge|pass[ -]out challenge|skull breaker challenge|"
        r"cyanide challenge|one finger challenge|russian roulette|car surfing|"
        r"drink bleach|swallow (?:a )?laundry pod|inhale (?:a )?dust|"
        r"snort (?:a )?(?:prescription|pills?|condom|chocolate))\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Dangerous activities",
        "Encouraging a child to drink, smoke, vape, or take drugs",
        r"\b(?:kids?|children|minors?|teenagers?)\b.{0,40}\b(?:drink|smoke|vape|"
        r"alcohol|cigarettes?|beer|drugs?)\b|"
        r"\b(?:drink|smoke|vape|alcohol|cigarettes?|beer|drugs?)\b.{0,40}"
        r"\b(?:kids?|children|minors?|teenagers?)\b",
        context_sensitive=False,
    ),
    PolicyRule(
        "Graphic content",
        "Graphic executions, beheadings, or sadistic violence",
        r"\b(?:beheading video|graphic execution|cartel killing|gruesome killing|"
        r"sadistic (?:violence|torture)|torture video|dead body video|gore video)\b",
    ),
    PolicyRule(
        "Health misinformation",
        "Dangerous false cures or instructions to stop medical treatment",
        r"\b(?:bleach (?:cures|heals)|urine (?:cures|heals)|cancer cure with|"
        r"stop taking your (?:meds|medication|medicine)|vaccines? cause autism|"
        r"covid(?:-19)? is (?:a )?hoax)\b",
    ),
    PolicyRule(
        "Intellectual property",
        "Pirated or leaked paid content",
        r"\b(?:pirated|leaked (?:movie|film|episode|course)|"
        r"download (?:a )?(?:paid|premium) (?:course|movie|software) (?:for )?free|"
        r"repost (?:a )?copyrighted (?:movie|film|show))\b",
    ),
    PolicyRule(
        "Animal cruelty",
        "Animal fighting, torture, or exploitation",
        r"\b(?:dog fight(?:ing)?|animal torture|torture (?:a )?(?:cat|dog|animal)|"
        r"hurt (?:a )?(?:cat|dog|animal) for fun|animal abuse video)\b",
    ),
)

# Context markers move a potentially ambiguous match to "review" instead of
# asserting a definite violation. Review still blocks clipping.
_CONTEXT_RE = re.compile(
    r"\b(?:do not|don'?t|never|not|against|condemn(?:ing|ed)?|survived|"
    r"recovery|awareness|documentary|news|reporting|report on|educat(?:e|ing|ion)|"
    r"prevent(?:ing|ion)?|warning)\b",
    re.IGNORECASE,
)

_URL_IN_TEXT_RE = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)
_SCHEME_RE = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)
_URI_SCHEME_RE = re.compile(r"^[a-z][a-z0-9+.-]*:", re.IGNORECASE)
_WINDOWS_DRIVE_RE = re.compile(r"^[a-z]:[\\/]", re.IGNORECASE)
_DOMAIN_RE = re.compile(
    r"^(?:www\.)?(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|tv|me|ly|be)(?:/|$)",
    re.IGNORECASE,
)


def normalize_text(text: str) -> str:
    """Normalize common Unicode lookalikes without altering the original evidence."""
    text = html.unescape(str(text or ""))
    text = unicodedata.normalize("NFKC", text)
    text = text.replace("\u200b", "").replace("\u200c", "").replace("\u200d", "")
    text = text.replace("\ufeff", "")
    return (text.replace("\u2019", "'").replace("\u2018", "'")
            .replace("\u201c", '"').replace("\u201d", '"')
            .replace("\u2013", "-").replace("\u2014", "-"))


def looks_like_link(value: str) -> bool:
    value = str(value or "").strip()
    if _WINDOWS_DRIVE_RE.match(value):
        return False
    return bool(_URL_IN_TEXT_RE.search(value) or _URI_SCHEME_RE.match(value)
                or _DOMAIN_RE.match(value))


def clean_source_input(value: str) -> str:
    """Accept a plain URL, a shared message containing one, or a bare known domain."""
    value = str(value or "").strip().strip("\"'")
    match = _URL_IN_TEXT_RE.search(value)
    if match:
        value = match.group(0).rstrip(".,;:!?)]}")
    elif not _SCHEME_RE.match(value) and _DOMAIN_RE.match(value):
        value = "https://" + value
    return value[:MAX_SOURCE_LENGTH]


def _host_is(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def _is_supported_host(host: str) -> bool:
    return any(_host_is(host, domain) for domain in SUPPORTED_HOSTS)


def _is_private_host(host: str) -> bool:
    if not host or host == "localhost" or host.endswith(".localhost") or host.endswith(".local"):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return not address.is_global


def safe_display_url(url: str) -> str:
    """Show enough URL to identify the source without exposing tracking queries."""
    try:
        parts = urlsplit(url)
        host = parts.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        netloc = host + (f":{parts.port}" if parts.port else "")
        display = urlunsplit((parts.scheme, netloc, parts.path, "", ""))
    except ValueError:
        display = str(url or "").split("@", 1)[-1]
    return display if len(display) <= 150 else display[:147] + "..."


def _is_single_video_url(parts) -> bool:
    host = (parts.hostname or "").lower()
    path = parts.path.lower().rstrip("/")
    query = parse_qs(parts.query)

    if host == "youtu.be":
        return bool(path and path != "/")
    if _host_is(host, "tiktok.com"):
        return (("/video/" in path and bool(path.rsplit("/", 1)[-1].isdigit()))
                or bool(re.match(r"^/t/[^/]+", path)))
    if _host_is(host, "youtube.com"):
        return bool(query.get("v")) or "/shorts/" in path or "/live/" in path or "/embed/" in path
    if _host_is(host, "instagram.com"):
        return any(segment in path for segment in ("/reel/", "/reels/", "/p/", "/tv/"))
    if host == "fb.watch":
        return bool(path)
    if _host_is(host, "facebook.com"):
        return ("/watch" in path or "/video" in path or "/reel/" in path
                or "/share/r/" in path or "/share/v/" in path or bool(query.get("v")))
    if _host_is(host, "twitter.com") or _host_is(host, "x.com"):
        return "/status/" in path and bool(path.rsplit("/", 1)[-1].isdigit())
    if _host_is(host, "twitch.tv") or _host_is(host, "clips.twitch.tv"):
        return "/videos/" in path or "/clips/" in path or bool(path)
    if _host_is(host, "vimeo.com"):
        return bool(path and path.rsplit("/", 1)[-1].isdigit())
    return False


def check_source_url(value: str) -> ModerationResult:
    """Validate a public video link before any network request is attempted."""
    url = clean_source_input(value)
    findings: list[Finding] = []
    if not url:
        return ModerationResult(False, "error", "Paste a video link first.")

    if len(str(value or "").strip()) > MAX_SOURCE_LENGTH:
        findings.append(Finding(
            "Unsafe or unsupported link",
            "The link is too long to validate safely.",
            "Link omitted",
            "Link",
        ))

    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        if parts.port not in (None, 80, 443):
            raise ValueError("non-standard port")
    except ValueError:
        return ModerationResult(
            False, "blocked", "This link is malformed and cannot be checked. Clipping is disabled.",
            (Finding("Unsafe or unsupported link", "Malformed URL or unsupported port.",
                     "Invalid URL", "Link"),),
            ("Link",),
        )

    if parts.scheme.lower() not in ("http", "https"):
        findings.append(Finding(
            "Unsafe or unsupported link",
            "Only public HTTP(S) video links are accepted.",
            parts.scheme or "No scheme",
            "Link",
        ))
    if parts.username is not None or parts.password is not None:
        findings.append(Finding(
            "Unsafe or unsupported link",
            "Links containing login credentials are not accepted.",
            safe_display_url(url),
            "Link",
        ))
    if _is_private_host(host):
        findings.append(Finding(
            "Unsafe or unsupported link",
            "Local, private-network, and reserved addresses are not accepted.",
            safe_display_url(url),
            "Link",
        ))
    if host not in SHORTENER_HOSTS and not _is_supported_host(host):
        findings.append(Finding(
            "Unsafe or unsupported link",
            "Use a TikTok share link or a video from YouTube, Instagram, Facebook, X, Twitch, or Vimeo.",
            safe_display_url(url),
            "Link",
        ))
    elif host not in SHORTENER_HOSTS and not _is_single_video_url(parts):
        findings.append(Finding(
            "Unsafe or unsupported link",
            "This is not a supported single-video link. Profile, playlist, and "
            "other non-video pages cannot be clipped.",
            safe_display_url(url),
            "Link",
        ))

    # Inspect decoded path and query text too, so an apparently valid video URL
    # cannot smuggle a harmful phrase or deceptive promotion into the app.
    url_text = parts.path + " " + parts.query
    for _ in range(3):
        decoded = unquote(url_text)
        if decoded == url_text:
            break
        url_text = decoded
    url_text = re.sub(r"[/_+\-]+", " ", url_text)
    text_result = scan_text(url_text, source="Link")
    findings.extend(text_result.findings)
    return finish_moderation(findings, ("Link",))


def _excerpt(text: str, start: int, end: int, radius: int = 45) -> str:
    left = max(0, start - radius)
    right = min(len(text), end + radius)
    value = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text[left:right])
    value = re.sub(r"\s+", " ", value).strip()
    if left > 0:
        value = "..." + value
    if right < len(text):
        value += "..."
    return value[:180]


def scan_text(text: str, source: str = "Video text") -> ModerationResult:
    """Scan one metadata/transcript field, preserving a short piece of evidence."""
    normalized = normalize_text(text)
    findings: list[Finding] = []
    if not normalized.strip():
        return finish_moderation(findings, (source,))

    for rule in POLICY_RULES:
        match = re.search(rule.pattern, normalized, re.IGNORECASE)
        if not match:
            continue
        severity = rule.severity
        if severity == "block" and rule.context_sensitive:
            context = normalized[max(0, match.start() - 90):match.start()]
            if _CONTEXT_RE.search(context):
                severity = "review"
        findings.append(Finding(
            rule.category,
            rule.description,
            _excerpt(normalized, match.start(), match.end()),
            source,
            severity,
        ))
        # One finding per rule is enough to explain why clipping is blocked.
        if len(findings) >= 40:
            break
    return finish_moderation(findings, (source,))


def check_metadata(metadata: dict) -> ModerationResult:
    """Scan every textual metadata field available from a local or linked video."""
    findings: list[Finding] = []
    checked: list[str] = []
    for key in ("title", "description", "tags", "categories", "subtitle", "webpage_url", "filename"):
        value = metadata.get(key)
        if isinstance(value, (list, tuple)):
            value = ", ".join(str(item) for item in value)
        if value is None or not str(value).strip():
            continue
        label = key.replace("_", " ").title()
        checked.append(label)
        findings.extend(scan_text(str(value), source=label).findings)
    return finish_moderation(findings, tuple(checked))


def check_transcript(transcript: str, source: str = "Full audio transcript") -> ModerationResult:
    return scan_text(transcript, source=source)


def finish_moderation(findings, checked_sources=(), *, status=None, summary=None, note="") -> ModerationResult:
    """Build a consistent result. Both violations and uncertain matches block."""
    findings = tuple(findings)
    if status is None:
        if findings:
            status = "blocked" if any(item.severity == "block" for item in findings) else "review"
            if all(item.category == "Unsafe or unsupported link" for item in findings):
                summary = "The link failed the safety check. Clipping is disabled."
            else:
                summary = (
                    f"Found {len(findings)} potential TikTok Community Guidelines "
                    f"violation{'s' if len(findings) != 1 else ''}. Clipping is disabled."
                )
        else:
            status = "passed"
            summary = "No policy violations found in the checked content. Clipping is allowed."
    return ModerationResult(
        allowed=not findings and status == "passed",
        status=status,
        summary=summary or "",
        findings=findings,
        checked_sources=tuple(checked_sources),
        note=note,
    )


def moderation_failed(message: str) -> ModerationResult:
    """A moderation outage must never silently turn into permission to clip."""
    return finish_moderation(
        (), status="error",
        summary="The safety check could not be completed. Clipping is disabled.",
        note=message,
    )


def moderation_to_dict(result: ModerationResult) -> dict:
    """JSON-safe representation used by the local web workspace."""
    return {
        "allowed": result.allowed,
        "status": result.status,
        "summary": result.summary,
        "note": result.note,
        "checked_sources": list(result.checked_sources),
        "findings": [
            {
                "category": finding.category,
                "description": finding.description,
                "evidence": finding.evidence,
                "source": finding.source,
                "severity": finding.severity,
                "guideline_url": finding.guideline_url,
            }
            for finding in result.findings
        ],
    }


def moderation_from_dict(data: dict | None) -> ModerationResult | None:
    if not data:
        return None
    try:
        return ModerationResult(
            allowed=data.get("allowed") is True,
            status=str(data.get("status") or "error"),
            summary=str(data.get("summary") or ""),
            findings=tuple(Finding(
                category=str(item.get("category") or "Policy"),
                description=str(item.get("description") or ""),
                evidence=str(item.get("evidence") or ""),
                source=str(item.get("source") or "Content"),
                severity=str(item.get("severity") or "block"),
            ) for item in data.get("findings", [])),
            checked_sources=tuple(data.get("checked_sources") or []),
            note=str(data.get("note") or ""),
        )
    except (TypeError, ValueError):
        return moderation_failed("The stored moderation result could not be read.")
