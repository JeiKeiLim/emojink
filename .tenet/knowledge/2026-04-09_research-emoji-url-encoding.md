# research-emoji-url-encoding

type: knowledge
source_job: 00000000-0000-0000-0000-000000000000
job_name: unknown
confidence: decision-only
created: 2026-04-09T11:28:56.635Z

## Findings

- **topic**: Emoji characters in URLs - encoding and browser behavior
- **key_findings**: ["Emojis in URLs must be percent-encoded as UTF-8 bytes. Most emoji use code points above U+FFFF, requiring 4 UTF-8 bytes each (e.g., rocket emoji = %F0%9F%9A%80)","Browsers display emoji in the address bar but internally use percent-encoded form for HTTP requests","JavaScript stores emoji above U+FFFF as surrogate pairs (two 16-bit code units) - use Array.from() or spread operator to correctly count emoji characters","For the curated ~200 emoji set, avoid ZWJ sequences (multi-codepoint emoji like family groups), skin tone modifiers, and flag sequences as they encode to variable-length byte sequences","Stick to single-codepoint emoji for consistent encoding behavior"]
- **recommended_approach**: Store emoji codes as Unicode strings in DB, use Python urllib.parse.quote for URL encoding in backend, and encodeURIComponent in frontend. For Redis keys, use the raw Unicode string. For URL routing, FastAPI handles percent-decoded paths natively.
- **limitations**: Some older email clients and messaging apps may strip or mangle emoji in URLs. Copy-to-clipboard should provide both the display URL and the percent-encoded URL.
- **confidence**: [research-verified]
