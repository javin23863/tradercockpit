#!/usr/bin/env python3
"""SEOForge-equivalent local SEO/AEO blog publisher and quality gate for Trader Cockpit.

Usage:
  python .github/scripts/publish_blog_post.py --next
  python .github/scripts/publish_blog_post.py --status
  python .github/scripts/publish_blog_post.py --article <spec.json> [--validate-only]
"""
from __future__ import annotations

import argparse
import copy
import html as htmllib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[2]
DOCS = REPO / "docs"
BLOG_DIR = DOCS / "blog"
BRAND_PATH = REPO / ".github" / "seo" / "brand-profile.v1.json"
PLAN_PATH = REPO / ".github" / "seo" / "content-plan.v1.json"
SEARCH_PAGES_PATH = REPO / ".github" / "search-pages.json"
UX_CONTRACTS_PATH = REPO / ".github" / "product" / "ux-page-contracts.v1.json"
SITEMAP_PATH = DOCS / "sitemap.xml"
SEARCH_INDEX_PATH = DOCS / "search-index.v1.json"
SITE_URL = "https://trader-cockpit.com/"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: dict, *, compact: bool = False) -> None:
    if compact:
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    else:
        text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    path.write_bytes(text.encode("utf-8"))


def esc(value: str) -> str:
    return htmllib.escape(value, quote=False)


def attr(value: str) -> str:
    return htmllib.escape(value, quote=True)


def strip_tags(value: str) -> str:
    return " ".join(htmllib.unescape(re.sub(r"<[^>]+>", " ", value)).split())


def ld_json(payload: dict) -> str:
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    return f'<script type="application/ld+json">{encoded}</script>'


def render_html(spec: dict, brand: dict) -> str:
    slug = spec["slug"]
    title = spec["title"].strip()
    desc = spec["description"].strip()
    h1 = (spec.get("h1") or title).strip()
    breadcrumb = (spec.get("breadcrumb") or title).strip()
    published = spec["published"].strip()
    lead = spec["lead"].strip()
    reading_minutes = int(spec.get("reading_minutes") or max(6, round(len(strip_tags(" ".join(s["html"] for s in spec["sections"])).split()) / 220)))
    canonical = f"{SITE_URL}blog/{slug}.html"

    faqs = spec["faqs"]
    faq_ld = ld_json({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": [
            {
                "@type": "Question",
                "name": item["q"].strip(),
                "acceptedAnswer": {"@type": "Answer", "text": strip_tags(item["a"])},
            }
            for item in faqs
        ],
    })

    takeaways_li = "".join(f"<li>{item}</li>" for item in spec["takeaways"])
    takeaways_html = (
        '<section class="article-section" id="key-takeaways">'
        '<div class="definition-card">'
        "<h2>Key takeaways</h2>"
        f"<ul>{takeaways_li}</ul>"
        "</div>"
        "</section>"
    )

    body_sections = []
    toc_items = ['<li><a href="#key-takeaways">Key takeaways</a></li>']
    for sec in spec["sections"]:
        sid = sec["id"].strip()
        heading = sec["heading"].strip()
        toc_label = (sec.get("toc") or heading).strip()
        toc_items.append(f'<li><a href="#{attr(sid)}">{esc(toc_label)}</a></li>')
        body_sections.append(
            f'<section class="article-section" id="{attr(sid)}">'
            f"<h2>{esc(heading)}</h2>"
            f'{sec["html"].strip()}'
            "</section>"
        )

    faq_blocks = "".join(
        f'<details class="qa"><summary>{esc(item["q"].strip())}</summary>'
        f'<div><p>{item["a"].strip()}</p></div></details>'
        for item in faqs
    )
    faq_section = (
        '<section class="article-section" id="faq">'
        "<h2>Frequently asked questions</h2>"
        f"{faq_blocks}"
        "</section>"
    )
    toc_items.append('<li><a href="#faq">FAQ</a></li>')

    sources_li = "".join(
        f'<li><a href="{attr(src["url"].strip())}" target="_blank" rel="noopener noreferrer">{esc(src["label"].strip())}</a>'
        + (f' — {esc(src["note"].strip())}' if src.get("note") else "")
        + "</li>"
        for src in spec["sources"]
    )
    sources_section = (
        '<section class="article-section" id="sources">'
        "<h2>Sources and verification notes</h2>"
        f"<ul>{sources_li}</ul>"
        f'<p class="note">{esc(brand["compliance"]["mandatory_disclaimer"])}</p>'
        "</section>"
    )
    toc_items.append('<li><a href="#sources">Sources</a></li>')

    related_links = "".join(
        f'<a class="related-link" href="{attr(rel["href"].strip())}">'
        f'<strong>{esc(rel["title"].strip())}</strong>'
        f'<span>{esc(rel["desc"].strip())}</span></a>'
        for rel in spec["related"]
    )
    related_section = (
        '<section class="article-section" id="next">'
        "<h2>Related guides</h2>"
        f'<div class="related-grid">{related_links}</div>'
        "</section>"
    )
    toc_items.append('<li><a href="#next">Related guides</a></li>')

    cta = brand["editorial_settings"]["cta"]
    cta_body = (spec.get("sidebar_cta_body") or cta["body"]).strip()
    aside_html = (
        '<aside class="article-aside" aria-label="Blog article navigation">'
        f'<div class="side-panel"><h2>On this page</h2><ul>{"".join(toc_items)}</ul></div>'
        '<div class="side-panel">'
        f'<h2>{esc(cta["heading"])}</h2>'
        f'<p class="micro">{esc(cta_body)}</p>'
        f'<a class="deep-link" href="{attr(cta["primary_link"])}">{esc(cta["primary_label"])}</a>'
        f'<a class="deep-link" href="{attr(cta["secondary_link"])}">{esc(cta["secondary_label"])}</a>'
        '<a class="deep-link" href="../features/">See every feature</a>'
        "</div>"
        "</aside>"
    )

    main_html = (
        '<main id="main" tabindex="-1">\n'
        '    <section class="article-hero"><div class="shell article-hero-inner">'
        f'<div class="breadcrumb"><a href="./">Blog</a><span>/</span><span>{esc(breadcrumb)}</span></div>'
        f"<h1>{esc(h1)}</h1>"
        f"<p>{esc(lead)}</p>"
        f'<div class="article-meta"><span>Published {esc(published)}</span><span>{reading_minutes} min read</span><span>Trader Cockpit team</span></div>'
        "</div></section>\n\n"
        '    <section class="section"><div class="shell article-layout"><article class="article-main">\n'
        f"      {takeaways_html}\n\n"
        + "\n\n".join(f"      {block}" for block in body_sections)
        + f"\n\n      {faq_section}\n\n"
        + f"      {sources_section}\n\n"
        + f"      {related_section}\n"
        + "    </article>\n"
        + f"    {aside_html}\n"
        + "    </div></section>\n"
        + "  </main>"
    )

    return (
        "<!doctype html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        '  <meta name="viewport" content="width=device-width,initial-scale=1">\n'
        '  <link rel="icon" href="/assets/reference-site/mark.svg" type="image/svg+xml">\n'
        f"  <title>{esc(title)}</title>\n"
        f'  <meta name="description" content="{attr(desc)}">\n'
        f'  <link rel="canonical" href="{attr(canonical)}">\n'
        '  <meta data-reference-shell="theme" name="theme-color" content="#080b0b">\n'
        f"  {faq_ld}\n"
        "</head>\n"
        '<body data-reference-content="true">\n'
        '  <a class="skip-link" href="#main">Skip to content</a>\n'
        '  <nav class="site-nav" aria-label="Primary"></nav>\n'
        f"  {main_html}\n"
        '  <footer class="site-footer"></footer>\n'
        "</body>\n"
        "</html>\n"
    )


def validate(spec: dict, brand: dict) -> tuple[list[str], str]:
    errors: list[str] = []
    slug = (spec.get("slug") or "").strip()
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        errors.append(f"invalid slug: {slug!r}")
    title = (spec.get("title") or "").strip()
    desc = (spec.get("description") or "").strip()
    published = (spec.get("published") or "").strip()
    if not title or len(title) > 70:
        errors.append(f"title must be 1..70 chars (got {len(title)})")
    if len(desc) < 100 or len(desc) > 165:
        errors.append(f"meta description must be 100..165 chars (got {len(desc)})")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", published):
        errors.append(f"published date must be YYYY-MM-DD (got {published!r})")
    if len(spec.get("takeaways") or []) < 4:
        errors.append("need at least 4 key takeaways")
    if len(spec.get("sections") or []) < 4:
        errors.append("need at least 4 body sections")
    if len(spec.get("faqs") or []) < 4:
        errors.append("need at least 4 FAQ items")
    if len(spec.get("sources") or []) < 3:
        errors.append("need at least 3 authoritative sources")
    if len(spec.get("related") or []) < 3:
        errors.append("need at least 3 related internal guides")
    if errors:
        return errors, ""

    rendered = render_html(spec, brand)
    if len(rendered.encode("utf-8")) > 95_000:
        errors.append(f"rendered HTML exceeds 95 KB safety ceiling ({len(rendered.encode('utf-8'))} bytes)")

    article_match = re.search(r"<article\b[^>]*>([\s\S]*?)</article>", rendered)
    article_html = article_match.group(1) if article_match else rendered
    plain_text = strip_tags(article_html)
    word_count = len(plain_text.split())
    min_words = int(brand["editorial_settings"].get("min_word_count", 1200))
    if word_count < min_words:
        errors.append(f"word count too low: {word_count} < {min_words}")
    if "<table" not in article_html:
        errors.append("article must include at least one structured comparison or framework <table>")
    if '<figure class="shot"' not in article_html:
        errors.append("article must embed at least one real Trader Cockpit screenshot (<figure class=\"shot\">)")
    if "<iframe" in rendered.lower():
        errors.append("eager <iframe> is forbidden by site hardening rules")
    if len(re.findall(r"<h1\b", rendered, re.I)) != 1:
        errors.append("page must have exactly one <h1>")

    lower_visible = strip_tags(rendered).lower()
    comp = brand["compliance"]
    for phrase in (
        *comp["banned_risky_phrases"],
        *comp["banned_slop_phrases"],
        *comp["banned_public_phrases"],
        "c:\\users\\",
        "github.io",
    ):
        if phrase.lower() in lower_visible:
            errors.append(f"prohibited phrase found in article copy: {phrase!r}")
    if "\ufffd" in plain_text or re.search(r"[A-Za-z]\?[A-Za-z]", plain_text):
        errors.append("possible broken UTF-8 encoding detected in visible text")

    blocked_domains = {d.lower() for d in comp.get("blocked_domains", [])}
    internal_links = set()
    for href in re.findall(r'href="([^"]+)"', article_html):
        if href.startswith("#") or href.startswith("mailto:"):
            continue
        parsed = urlsplit(href)
        if parsed.scheme in {"http", "https"}:
            host = parsed.netloc.lower().removeprefix("www.")
            if any(host == bd or host.endswith("." + bd) for bd in blocked_domains):
                errors.append(f"blocked external domain referenced: {href}")
        else:
            rel_path = parsed.path
            target = (BLOG_DIR / rel_path).resolve()
            if rel_path.endswith("/") or target.is_dir():
                target = target / "index.html"
            if not target.is_file() or DOCS.resolve() not in target.parents:
                errors.append(f"broken internal link: {href} -> {target}")
            else:
                internal_links.add(rel_path)

    min_links = int(brand["editorial_settings"]["internal_linking"].get("min_links", 3))
    if len(internal_links) < min_links:
        errors.append(f"too few unique internal links ({len(internal_links)} < {min_links})")

    for src in re.findall(r'<img\b[^>]*\bsrc="([^"]+)"', article_html):
        target = (BLOG_DIR / urlsplit(src).path).resolve()
        if not target.is_file() or DOCS.resolve() not in target.parents:
            errors.append(f"missing local screenshot asset: {src}")

    for anchor in re.findall(r"<a\b[^>]*>", rendered):
        if 'target="_blank"' in anchor and "noopener" not in anchor:
            errors.append(f"target=_blank anchor missing rel=noopener: {anchor}")

    return errors, rendered


def update_sitemap(slug: str, published: str) -> None:
    url = f"{SITE_URL}blog/{slug}.html"
    text = SITEMAP_PATH.read_text(encoding="utf-8")
    if f"<loc>{url}</loc>" in text:
        return
    entry = (
        "  <url>\n"
        f"    <loc>{url}</loc>\n"
        f"    <lastmod>{published}</lastmod>\n"
        "    <changefreq>monthly</changefreq>\n"
        "    <priority>0.7</priority>\n"
        "  </url>\n"
    )
    marker = re.search(r"(  <url>\s*<loc>https://trader-cockpit\.com/blog/[^<]+</loc>[\s\S]*?  </url>\n)(?!  <url>\s*<loc>https://trader-cockpit\.com/blog/)", text)
    if marker:
        idx = marker.end()
        text = text[:idx] + entry + text[idx:]
    else:
        text = text.replace("</urlset>", entry + "</urlset>", 1)
    SITEMAP_PATH.write_bytes(text.encode("utf-8"))


def update_search_pages(slug: str, published: str) -> None:
    data = load_json(SEARCH_PAGES_PATH)
    rel = f"blog/{slug}.html"
    existing = data["dates"].get(rel)
    data["dates"][rel] = {
        "published": existing["published"] if existing else published,
        "modified": published,
    }
    blog_idx = data["dates"].setdefault("blog/index.html", {"published": "2026-12-09", "modified": published})
    blog_idx["modified"] = published
    write_json(SEARCH_PAGES_PATH, data)


def update_search_index(slug: str, spec: dict) -> None:
    data = load_json(SEARCH_INDEX_PATH)
    rel = f"blog/{slug}.html"
    entry_id = f"blog.{slug}"
    terms = spec.get("search_terms") or [spec["title"]]
    row = {
        "id": entry_id,
        "title": (spec.get("h1") or spec["title"]).strip(),
        "path": rel,
        "kind": "blog",
        "summary": spec["description"].strip(),
        "terms": terms,
    }
    entries = data.get("entries", [])
    for idx, existing in enumerate(entries):
        if existing.get("path") == rel or existing.get("id") == entry_id:
            entries[idx] = row
            break
    else:
        entries.append(row)
    write_json(SEARCH_INDEX_PATH, data)


def update_ux_contracts(slug: str, html_path: Path) -> None:
    data = load_json(UX_CONTRACTS_PATH)
    rel = f"blog/{slug}.html"
    text = html_path.read_text(encoding="utf-8")
    title = strip_tags(re.search(r"<title>(.*?)</title>", text, re.S).group(1))
    h1 = strip_tags(re.search(r"<h1[^>]*>(.*?)</h1>", text, re.S).group(1))

    template = next(
        (p for p in data["pages"] if p["path"].startswith("blog/") and p["path"] != "blog/index.html"),
        None,
    )
    if template is None:
        raise RuntimeError("No existing blog article contract template found in ux-page-contracts.v1.json")

    row = copy.deepcopy(template)
    row["path"] = rel
    row["route"] = f"/{rel}"
    row["title"] = title
    row["reviewed_h1"] = h1
    row["hierarchy"]["focal_point"] = h1
    row["audit"] = {"status": "pending_visual_review", "visual_approval": False}

    pages = data["pages"]
    other_pages = [p for p in pages if not p.get("path", "").startswith("blog/")]
    blog_pages = [p for p in pages if p.get("path", "").startswith("blog/") and p.get("path") != rel]
    blog_pages.append(row)
    blog_pages.sort(key=lambda p: p["path"])
    data["pages"] = other_pages + blog_pages
    data["page_count"] = len(data["pages"])
    write_json(UX_CONTRACTS_PATH, data, compact=True)


def update_content_plan(slug: str, published: str) -> None:
    plan = load_json(PLAN_PATH)
    for item in plan.get("articles", []):
        if item.get("slug") == slug:
            item["status"] = "Published"
            item["published_at"] = published
            item["url"] = f"{SITE_URL}blog/{slug}.html"
            break
    write_json(PLAN_PATH, plan)


def run_step(cmd: list[str]) -> None:
    res = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True)
    if res.stdout:
        print(res.stdout.strip())
    if res.returncode != 0:
        if res.stderr:
            print(res.stderr.strip(), file=sys.stderr)
        raise SystemExit(res.returncode)


def cmd_next() -> int:
    brand = load_json(BRAND_PATH)
    plan = load_json(PLAN_PATH)
    nxt = next((a for a in plan["articles"] if a.get("status") == "Planned"), None)
    existing_slugs = sorted(p.stem for p in BLOG_DIR.glob("*.html") if p.name != "index.html")
    payload = {
        "next_article": nxt,
        "remaining_planned": sum(1 for a in plan["articles"] if a.get("status") == "Planned"),
        "published_count": sum(1 for a in plan["articles"] if a.get("status") == "Published"),
        "existing_blog_slugs": existing_slugs,
        "brand_summary": brand["brand"],
        "editorial_settings": brand["editorial_settings"],
        "compliance": brand["compliance"],
    }
    print(json.dumps(payload, indent=2, ensure_ascii=False))
    return 0


def cmd_status() -> int:
    plan = load_json(PLAN_PATH)
    articles = plan.get("articles", [])
    pub = [a for a in articles if a.get("status") == "Published"]
    planned = [a for a in articles if a.get("status") == "Planned"]
    print(f"SEO Content Plan: {len(pub)}/{len(articles)} published, {len(planned)} planned")
    if pub:
        print("Latest published:", pub[-1]["date"], pub[-1]["slug"])
    if planned:
        print("Next queued:     ", planned[0]["date"], planned[0]["slug"], f"({planned[0]['primary_keyword']})")
    return 0


def cmd_article(article_path: Path, validate_only: bool) -> int:
    brand = load_json(BRAND_PATH)
    spec = load_json(article_path)
    errors, rendered = validate(spec, brand)
    if errors:
        print("BLOG QUALITY GATE: FAIL")
        for err in errors:
            print(f"- {err}")
        return 1

    words = len(strip_tags(re.search(r"<article\b[^>]*>([\s\S]*?)</article>", rendered).group(1)).split())
    print(f"BLOG QUALITY GATE: PASS (slug={spec['slug']}, words={words}, bytes={len(rendered.encode('utf-8'))})")
    if validate_only:
        return 0

    slug = spec["slug"]
    published = spec["published"]
    html_path = BLOG_DIR / f"{slug}.html"
    html_path.write_bytes(rendered.encode("utf-8"))

    update_search_pages(slug, published)
    update_sitemap(slug, published)
    update_search_index(slug, spec)
    update_content_plan(slug, published)

    py = sys.executable
    run_step([py, ".github/scripts/site_chrome.py"])
    run_step([py, ".github/scripts/search_metadata.py"])
    update_ux_contracts(slug, html_path)

    # Full local verification suite
    for script in (
        ".github/scripts/check_site_hardening.py",
        ".github/scripts/check_public_claims.py",
        ".github/scripts/check_public_ux.py",
        ".github/scripts/site_chrome.py",
        ".github/scripts/search_metadata.py",
        ".github/scripts/generate_community_pages.py",
    ):
        args = [py, script] + (["--check"] if script.endswith(("site_chrome.py", "search_metadata.py", "generate_community_pages.py")) else [])
        run_step(args)
    run_step(["node", ".github/scripts/test_custom_domain.mjs"])
    print(f"PUBLISHED: {SITE_URL}blog/{slug}.html")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Trader Cockpit SEO/AEO blog publisher")
    ap.add_argument("--next", action="store_true", help="Print the next planned article brief and brand rules as JSON")
    ap.add_argument("--status", action="store_true", help="Print calendar progress summary")
    ap.add_argument("--article", type=Path, help="Path to article JSON spec to validate and publish")
    ap.add_argument("--validate-only", action="store_true", help="Run quality & compliance checks without writing files")
    args = ap.parse_args()

    if args.next:
        return cmd_next()
    if args.status:
        return cmd_status()
    if args.article:
        return cmd_article(args.article, args.validate_only)
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
