#!/usr/bin/env python3
"""
Export the guest-facing copy of the Apartmány Jadranka website into one MS Word
document that the owner can review and edit.

Run:
    uv run --with python-docx --with beautifulsoup4 python3 export-texty.py

Scope: core marketing copy + terms. Photo alt-captions, the calendar/reservation
form UI strings (calendar.js) and pure navigation labels are intentionally left out.
Commented-out (draft) sections such as #leto / #aktivity are not live and are
excluded automatically (BeautifulSoup does not expose comment contents as elements).

Each text block is prefixed with a small muted source label like
    [apartman-1 › O apartmánu › odstavec 1]
so edits made in Word can be located and applied back to the HTML by hand.
"""

import re
import sys
from pathlib import Path

from bs4 import BeautifulSoup, Comment
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor

ROOT = Path(__file__).resolve().parent / "site"
OUT = ROOT.parent / "texty-web-jadranka.docx"
GENERATED = "16. 7. 2026"

LABEL_GRAY = RGBColor(0x99, 0x99, 0x99)


# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #
def norm(s: str) -> str:
    """Collapse all whitespace runs into single spaces."""
    return re.sub(r"\s+", " ", s or "").strip()


def txt(el) -> str:
    """Clean text of an element, merging inline <em>/<br>/<strong>."""
    if el is None:
        return ""
    return norm(el.get_text(" ", strip=True))


def load(name: str) -> BeautifulSoup:
    html = (ROOT / name).read_text(encoding="utf-8")
    return BeautifulSoup(html, "html.parser")


def sel1(scope, css):
    return scope.select_one(css)


# --------------------------------------------------------------------------- #
# Document builder
# --------------------------------------------------------------------------- #
class Doc:
    def __init__(self):
        self.d = Document()
        self.page = ""       # current page slug, e.g. "apartman-1"
        self.section = ""    # current section name
        self.counters = {}   # role -> running index within the current section
        self.blocks = 0      # total copy blocks emitted (for the summary)

    # -- structure ---------------------------------------------------------- #
    def title_block(self):
        h = self.d.add_heading("Apartmány Jadranka — texty webu", level=0)
        p = self.d.add_paragraph(
            f"Vygenerováno z živého webu dne {GENERATED}. "
            "Text můžete upravovat přímo v tomto dokumentu — malé šedé štítky "
            "v hranatých závorkách (např. [apartman-1 › O apartmánu › odstavec 1]) "
            "slouží jen k dohledání textu na webu, klidně je ignorujte."
        )
        for r in p.runs:
            r.font.size = Pt(10)
            r.font.color.rgb = RGBColor(0x55, 0x55, 0x55)
        self._toc()
        self.d.add_page_break()

    def _toc(self):
        p = self.d.add_paragraph()
        run = p.add_run()
        begin = OxmlElement("w:fldChar")
        begin.set(qn("w:fldCharType"), "begin")
        instr = OxmlElement("w:instrText")
        instr.set(qn("xml:space"), "preserve")
        instr.text = 'TOC \\o "1-3" \\h \\z \\u'
        sep = OxmlElement("w:fldChar")
        sep.set(qn("w:fldCharType"), "separate")
        placeholder = OxmlElement("w:t")
        placeholder.text = "Obsah se zobrazí po otevření ve Wordu (F9 pro aktualizaci)."
        end = OxmlElement("w:fldChar")
        end.set(qn("w:fldCharType"), "end")
        for node in (begin, instr, sep, placeholder, end):
            run._r.append(node)

    def start_page(self, title, slug):
        self.page = slug
        self.section = ""
        self.counters = {}
        self.d.add_heading(title, level=1)

    def start_section(self, name):
        self.section = name
        self.counters = {}
        self.d.add_heading(name, level=2)

    def sub(self, name):
        self.d.add_heading(name, level=3)

    # -- content ------------------------------------------------------------ #
    def _label(self, role):
        p = self.d.add_paragraph()
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(4)
        run = p.add_run(f"[{self.page} › {self.section} › {role}]")
        run.font.size = Pt(8)
        run.font.color.rgb = LABEL_GRAY

    def _role(self, role, numbered):
        if not numbered:
            return role
        self.counters[role] = self.counters.get(role, 0) + 1
        return f"{role} {self.counters[role]}"

    def block(self, role, text, *, bullet=False, numbered=False):
        text = norm(text)
        if not text:
            return
        self._label(self._role(role, numbered))
        style = "List Bullet" if bullet else None
        self.d.add_paragraph(text, style=style)
        self.blocks += 1

    def save(self):
        self.d.save(OUT)


# --------------------------------------------------------------------------- #
# index.html
# --------------------------------------------------------------------------- #
def export_index(doc: Doc):
    soup = load("index.html")
    doc.start_page("Úvodní stránka (index.html)", "index")

    # Hero
    hero = sel1(soup, "section.hero")
    doc.start_section("Hero")
    doc.block("štítek", txt(sel1(hero, ".hero-tag")))
    doc.block("nadpis", txt(hero.find("h1")))
    doc.block("podtitulek", txt(sel1(hero, ".hero-sub")))
    for a in hero.select(".hero-actions a"):
        doc.block("tlačítko", txt(a), numbered=True)

    # Ubytování
    apt = sel1(soup, "section.apartments")
    doc.start_section("Ubytování")
    doc.block("štítek", txt(sel1(apt, ".section-tag")))
    doc.block("nadpis", txt(sel1(apt, ".section-title")))
    doc.block("popis", txt(sel1(apt, ".section-desc")))
    for p in apt.select(".apt-intro p"):
        doc.block("úvodní odstavec", txt(p), numbered=True)
    for card in apt.select(".apt-card"):
        name = txt(sel1(card, ".apt-name"))
        meta = " · ".join(txt(s) for s in card.select(".apt-meta span"))
        price = txt(sel1(card, ".apt-price"))
        doc.block("karta apartmánu", f"{name} — {meta} · {price}", numbered=True)

    # Dostupnost
    cal = sel1(soup, "section.calendar-section")
    doc.start_section("Dostupnost (kalendář)")
    doc.block("štítek", txt(sel1(cal, ".section-tag")))
    doc.block("nadpis", txt(sel1(cal, ".section-title")))
    doc.block("popis", txt(sel1(cal, ".section-desc")))

    # Galerie
    gal = sel1(soup, "section.gallery-section")
    doc.start_section("Galerie")
    doc.block("štítek", txt(sel1(gal, ".section-tag")))
    doc.block("nadpis", txt(sel1(gal, ".section-title")))
    doc.block("popis", txt(sel1(gal, ".section-desc")))
    for c in gal.select(".gallery-card"):
        title = txt(sel1(c, ".gallery-card-title"))
        desc = txt(sel1(c, ".gallery-card-desc"))
        doc.block("dlaždice galerie", f"{title} — {desc}", numbered=True)
    for gsec in gal.select(".gallery-source .gal-section"):
        topic = txt(sel1(gsec, ".gal-topic-title"))
        if topic:
            doc.sub(f"Galerie — {topic}")
        for st in gsec.select(".gal-subtopic"):
            sub_t = txt(sel1(st, ".gal-subtopic-title"))
            desc = txt(sel1(st, ".gal-subtopic-desc"))
            meta = txt(sel1(st, ".gal-subtopic-meta"))
            parts = [x for x in (sub_t and f"{sub_t} —", desc, meta and f"({meta})") if x]
            doc.block("popis fotosekce", " ".join(parts), numbered=True)

    # Služby
    svc = sel1(soup, "section.services")
    doc.start_section("Služby")
    doc.block("štítek", txt(sel1(svc, ".section-tag")))
    doc.block("nadpis", txt(sel1(svc, ".section-title")))
    for card in svc.select(".service-card"):
        title = txt(sel1(card, ".service-card-title"))
        text = txt(sel1(card, ".service-card-text"))
        doc.block("služba", f"{title} — {text}", numbered=True)
    for p in svc.select(".service-footnotes p"):
        doc.block("poznámka pod čarou", txt(p), numbered=True)

    # Recenze
    rev = sel1(soup, "section.reviews")
    doc.start_section("Recenze")
    doc.block("štítek", txt(sel1(rev, ".section-tag")))
    doc.block("nadpis", txt(sel1(rev, ".section-title")))
    rating = txt(sel1(rev, ".reviews-rating-number"))
    link = txt(sel1(rev, ".reviews-summary-link"))
    doc.block("souhrn hodnocení", f"{rating} — {link}")
    for card in rev.select(".review-card"):
        text = txt(sel1(card, ".review-text"))
        author = txt(sel1(card, ".review-author"))
        doc.block("recenze", f"„{text}“ — {author}", numbered=True)

    # Doprava
    tr = sel1(soup, "section.transport")
    doc.start_section("Doprava")
    doc.block("štítek", txt(sel1(tr, ".section-tag")))
    doc.block("nadpis", txt(sel1(tr, ".section-title")))
    for card in tr.select(".transport-card"):
        title = txt(card.find("h3"))
        text = txt(card.find("p"))
        doc.block("způsob dopravy", f"{title} — {text}", numbered=True)

    # Kontakt
    ct = sel1(soup, "section.contact")
    doc.start_section("Kontakt")
    doc.block("štítek", txt(sel1(ct, ".section-tag")))
    doc.block("nadpis", txt(sel1(ct, ".section-title")))
    for card in ct.select(".transport-card"):
        title = txt(card.find("h3"))
        text = txt(card.find("p"))
        doc.block("kontakt", f"{title} — {text}", numbered=True)

    # CTA
    cta = sel1(soup, "section.cta-section")
    doc.start_section("Závěrečná výzva (CTA)")
    doc.block("nadpis", txt(sel1(cta, ".section-title")))
    doc.block("popis", txt(sel1(cta, ".section-desc")))
    for a in cta.select(".cta-actions a"):
        doc.block("tlačítko", txt(a), numbered=True)


# --------------------------------------------------------------------------- #
# apartman-*.html / studio-6.html  (shared structure)
# --------------------------------------------------------------------------- #
def export_apartment(doc: Doc, filename: str, page_title: str, slug: str):
    soup = load(filename)
    doc.start_page(page_title, slug)

    # Header
    hdr = sel1(soup, "header.det-header")
    doc.start_section("Hlavička")
    doc.block("název", txt(sel1(hdr, ".det-header-name")))
    doc.block("tagline", txt(sel1(hdr, ".det-header-tagline")))
    for stat in hdr.select(".det-header-stat"):
        val = txt(sel1(stat, ".det-header-stat-val"))
        lab = txt(sel1(stat, ".det-header-stat-label"))
        doc.block("údaj", f"{val} {lab}", numbered=True)

    # Fotogalerie (heading text only; alt captions excluded by scope)
    photo = sel1(soup, "section.apt-photo-section")
    if photo:
        doc.start_section("Fotogalerie")
        doc.block("štítek", txt(sel1(photo, ".section-tag")))
        doc.block("nadpis", txt(sel1(photo, ".section-title")))
        doc.block("popis", txt(sel1(photo, ".section-desc")))

    # O apartmánu
    ov = sel1(soup, "section.det-overview")
    doc.start_section("O apartmánu")
    doc.block("štítek", txt(sel1(ov, ".section-tag")))
    doc.block("nadpis", txt(sel1(ov, ".section-title")))
    for p in ov.select(".about-text"):
        doc.block("odstavec", txt(p), numbered=True)

    # Vybavení
    am = sel1(soup, "section.det-amenities")
    doc.start_section("Vybavení")
    doc.block("štítek", txt(sel1(am, ".section-tag")))
    doc.block("nadpis", txt(sel1(am, ".section-title")))
    for picto in am.select(".det-amenity-picto"):
        title = txt(sel1(picto, ".det-amenity-picto-title"))
        text = txt(sel1(picto, ".det-amenity-picto-text"))
        doc.block("hlavní vybavení", f"{title} — {text}", numbered=True)
    sub = sel1(am, ".det-amenity-subhead")
    if sub:
        doc.sub(txt(sub))
    for col in am.select(".det-amenity-col"):
        cat = txt(sel1(col, ".det-amenity-cat"))
        if cat:
            doc.block("kategorie vybavení", cat, numbered=True)
        for li in col.select(".det-amenity-list li"):
            doc.block("položka vybavení", txt(li), bullet=True)

    # Ceny
    pr = sel1(soup, "section.det-pricing")
    doc.start_section("Ceny")
    doc.block("štítek", txt(sel1(pr, ".section-tag")))
    doc.block("nadpis", txt(sel1(pr, ".section-title")))
    for card in pr.select(".det-price-card"):
        season = txt(sel1(card, ".det-price-season"))
        dates = txt(sel1(card, ".det-price-dates"))
        num = txt(sel1(card, ".det-price-num"))
        cur = txt(sel1(card, ".det-price-cur"))
        doc.block("cena", f"{season} ({dates}): {num} {cur}", numbered=True)

    # Dostupnost
    cal = sel1(soup, "section.calendar-section")
    if cal:
        doc.start_section("Dostupnost (kalendář)")
        doc.block("štítek", txt(sel1(cal, ".section-tag")))
        doc.block("nadpis", txt(sel1(cal, ".section-title")))
        doc.block("popis", txt(sel1(cal, ".section-desc")))
    # .det-more-apts intentionally skipped (duplicated cross-link cards)


# --------------------------------------------------------------------------- #
# podminky.html
# --------------------------------------------------------------------------- #
def export_terms(doc: Doc):
    soup = load("podminky.html")
    doc.start_page("Podmínky ubytování (podminky.html)", "podminky")

    hdr = sel1(soup, "header.det-header")
    doc.start_section("Hlavička")
    doc.block("název", txt(sel1(hdr, ".det-header-name")))
    doc.block("tagline", txt(sel1(hdr, ".det-header-tagline")))

    terms = sel1(soup, ".terms")
    doc.start_section("Podmínky")
    updated = sel1(terms, ".terms-updated")
    if updated:
        doc.block("platnost od", txt(updated))
    for child in terms.find_all(recursive=False):
        classes = child.get("class") or []
        if child.name == "h2":
            doc.sub(txt(child))
        elif child.name == "ul":
            for li in child.find_all("li", recursive=False):
                doc.block("položka", txt(li), bullet=True)
        elif child.name == "p" and "terms-updated" not in classes:
            role = "poznámka" if "terms-note" in classes else "odstavec"
            doc.block(role, txt(child), numbered=(role == "odstavec"))


# --------------------------------------------------------------------------- #
# footer.html (shared)
# --------------------------------------------------------------------------- #
def export_footer(doc: Doc):
    soup = load("footer.html")
    doc.start_page("Společné — patička (footer.html)", "footer")
    doc.start_section("Patička")
    doc.block("značka", txt(sel1(soup, ".footer-brand")))
    doc.block("adresa", txt(sel1(soup, ".footer-addr-lines")))
    for a in soup.select('.footer-address a[href^="tel:"]'):
        doc.block("telefon", txt(a), numbered=True)
    email = sel1(soup, ".footer-email")
    if email:
        doc.block("e-mail", txt(email))
    bottom = sel1(soup, ".footer-bottom")
    if bottom:
        year = bottom.find("span")
        doc.block("copyright", txt(year))


# --------------------------------------------------------------------------- #
def main():
    doc = Doc()
    doc.title_block()

    export_index(doc)

    apartments = [
        ("apartman-1.html", "Apartmán 1 (apartman-1.html)", "apartman-1"),
        ("apartman-2.html", "Apartmán 2 (apartman-2.html)", "apartman-2"),
        ("apartman-3.html", "Apartmán 3 (apartman-3.html)", "apartman-3"),
        ("apartman-4.html", "Apartmán 4 (apartman-4.html)", "apartman-4"),
        ("apartman-5.html", "Apartmán 5 (apartman-5.html)", "apartman-5"),
        ("studio-6.html", "Studio 6 (studio-6.html)", "studio-6"),
    ]
    for filename, title, slug in apartments:
        export_apartment(doc, filename, title, slug)

    export_terms(doc)
    export_footer(doc)

    doc.save()
    print(f"✓ Napsáno: {OUT.name}")
    print(f"  Bloků textu: {doc.blocks}")


if __name__ == "__main__":
    sys.exit(main())
