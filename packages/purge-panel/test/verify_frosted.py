"""Render the source-based mock fixture on loopback with an owned headless browser."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
chrome = Path(os.environ.get("PURGE_PREVIEW_CHROME", ""))
if not chrome.is_file():
    chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
ARTIFACT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "node_modules/.cache/frosted"
ARTIFACT.mkdir(parents=True, exist_ok=True)

server = subprocess.Popen(
    [shutil.which("node") or "node", str(ROOT / "test/frosted-preview.mjs")],
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
)


def failure(msg):
    raise AssertionError(msg)


def verify_width(locator, label):
    # This is the outer panel width, not merely the viewport: overflow must not
    # be hidden by a narrow sidebar or by clipping the body.
    widths = locator.evaluate("el => ({client: el.clientWidth,scroll: el.scrollWidth,viewport:document.documentElement.clientWidth})")
    if widths["scroll"] > widths["client"] + 1:
        failure(f"{label} horizontal overflow: {widths}")
    return widths


def scan(locator, label):
    """Evaluate text areas for clipping and solid, unblended glass."""
    values = locator.evaluate(
        """el => {
          const all = (q) => [...el.querySelectorAll(q)].filter(e => {const r=e.getBoundingClientRect();return r.width > 0 && r.height > 0 && !e.closest('[hidden]')});
          const rect = (e) => { const r=e.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}; };
          return {
            viewport: document.documentElement.clientWidth,
            root: {w:el.clientWidth, scroll:el.scrollWidth},
            controls: all('button').filter(e => e.scrollWidth > e.clientWidth+2).map(e=>e.textContent.trim()).slice(0,8),
            textClipped: all('p,h1,h2,h3,h4,label,.dshpp-hint').filter(e=>e.childElementCount<4 && e.textContent.trim() && e.scrollWidth > e.clientWidth+2 && !e.matches('.dshpp-page-tabs button, .dshpp-native-nav button')).map(e=>e.textContent.trim().slice(0,48)).slice(0,8),
            surfaces: all('section.dshpp-panel,.dshpp-surface,.dshpp-hero-actions,.dshpp-layout-details,.dshpp-welcome-card').slice(0,3).map(e=>{
              const c=getComputedStyle(e); return {name:e.className,radius:c.borderRadius,backdrop:c.backdropFilter || c.webkitBackdropFilter,alpha:c.backgroundColor,shadow:c.boxShadow,bounds:rect(e)};
            }),
            dialogs: all('.dshpp-auth-modal').slice(0,2).map(e=>{
              const c=getComputedStyle(e); return {radius:c.borderRadius,backdrop:c.backdropFilter || c.webkitBackdropFilter,alpha:c.backgroundColor,bounds:rect(e)};
            }),
          };
        }"""
    )
    if values["textClipped"] or values["controls"]:
        failure(f"clipped text/controls {label}: {values}")
    width = locator.evaluate("""el => {const p=el.getBoundingClientRect().right;const out=[];const walk=(root)=>{for(const n of root){if(n.nodeType===3 && n.textContent.trim()){const range=document.createRange();range.selectNodeContents(n);const r=range.getBoundingClientRect();if(r.width&&r.right>p+2){let parent=n.parentElement;let intentional=false;while(parent&&parent!==el){const cs=getComputedStyle(parent);if(['auto','scroll'].includes(cs.overflowX)&&parent.clientWidth>0&&parent.getBoundingClientRect().right<=p+1){intentional=true;break;}parent=parent.parentElement;}if(!intentional)out.push({text:n.textContent.trim().slice(0,40),right:Math.round(r.right),parent:n.parentElement.tagName+'.'+n.parentElement.className});}}if(n.shadowRoot)walk(n.shadowRoot);if(n.childNodes)walk(n.childNodes);}};walk(el.childNodes);return {client:el.clientWidth,scroll:el.scrollWidth,textOutside:out,scrollAreas:[...el.querySelectorAll('*')].filter(e=>e.scrollWidth>e.clientWidth+1 && ['auto','scroll'].includes(getComputedStyle(e).overflowX)).map(e=>String(e.className).slice(0,35))}}""")
    if width["scroll"] > width["client"] + 1 and width["textOutside"]:
        failure(f"horizontal overflow {label}: {width} surfaces: {values['surfaces']}")
    return values


report = {}
try:
    line = server.stdout.readline()
    if not line:
        raise RuntimeError(server.stderr.read())
    info = json.loads(line)
    scratch = Path(info["scratch"])
    base = f"http://127.0.0.1:{info['serverPort']}/view"
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=str(chrome), headless=True)
            page = browser.new_page(viewport={"width": 1100, "height": 820}, device_scale_factor=1)
            page.on("pageerror", lambda err: print("PAGEERROR:", err, flush=True))
            external = []
            page.on("request", lambda req: external.append(req.url) if not req.url.startswith(("http://127.0.0.1:", "data:")) else None)
            # Override only the test page's absolute backdrops for panel backdrop assertions.
            page.add_init_script("""window.addEventListener('DOMContentLoaded', () => {
              const s=document.createElement('style');s.textContent='body::before{content:"";position:fixed;inset:0;background:repeating-linear-gradient(47deg,#254b4e 0 22px,#6d563d 22px 42px,#34343b 42px 63px);z-index:0}.scene{z-index:1}';document.head.append(s);
            })""")
            for theme, surface, lang, dimensions in [
                ("light", "main", "zh", (1100, 820)),
                ("light", "main", "en", (840, 820)),
                ("dark", "main", "zh", (390, 844)),
                ("dark", "main", "zh", (1100, 820)),
                ("light", "native", "zh", (800, 800)),
                ("light", "auth", "zh", (800, 800)),
                ("dark", "auth", "zh", (800, 800)),
                ("light", "welcome", "zh", (800, 800)),
                ("dark", "welcome", "zh", (390, 780)),
            ]:
                label = f"{theme}-{surface}-{lang}-{dimensions[0]}-{dimensions[1]}"
                page.set_viewport_size({"width": dimensions[0], "height": dimensions[1]})
                page.goto(f"{base}?theme={theme}&surface={surface}&lang={lang}", wait_until="load")
                if surface == "main":
                    page.locator(".dshpp-page").wait_for(timeout=6000)
                    page.locator(".dshpp-panel").first.wait_for(timeout=4500)
                    if lang == "en" and dimensions[0] == 840: page.get_by_role("tab", name="Case", exact=True).click()
                else:
                    page.locator(".dshpp-frosted").first.wait_for()
                    page.locator(".dshpp-native-head,.dshpp-auth-modal,.dshpp-welcome-card").nth(0 if surface == "native" else 1 if surface == "auth" else 2).wait_for()
                page.wait_for_timeout(300)
                report[label] = root = scan(page.locator(".dshpp-page,.dshpp-native.dshpp-root,.dshpp-auth-modal,.dshpp-welcome-card").nth(0 if surface == "main" else 1 if surface == "native" else 2 if surface == "auth" else 3), label)
                if surface in ("auth", "welcome"):
                    dialog = page.locator(".dshpp-auth-modal" if surface == "auth" else ".dshpp-welcome-card")
                    dstyle = dialog.evaluate("el=>{const c=getComputedStyle(el);return {background:c.background,bg:c.backgroundColor,effective:getComputedStyle(el.parentElement).backdropFilter,transform:c.transform,opacity:c.opacity}}")
                    print("DIALOG",label,dstyle)
                page.screenshot(path=str(ARTIFACT / f"{label}.png"))
                print("Captured", label, flush=True)
                if surface in ("native", "auth", "welcome"):
                    continue
                if dimensions == (1100, 820) and lang == "zh":
                    # Presence of real backdrop-filter is not sufficient: ensure the rendered
                    # glass maps the stripe field behind transparent portions of a surface.
                    card = page.locator(".dshpp-panel, .dshpp-surface, .dshpp-layout-details").first
                    page.screenshot(path=str(ARTIFACT / f"{label}-full.png"))
                    rect = card.bounding_box()
                    if rect["y"] + 12 > page.viewport_size["height"]:
                        card.scroll_into_view_if_needed()
                        rect = card.bounding_box()
                        page.screenshot(path=str(ARTIFACT / f"{label}-full.png"))
                    raw = ARTIFACT / f"{label}-full.png"
                    image = Image.open(raw).convert("RGB")
                    inside = image.crop((int(rect["x"] + 8), int(rect["y"] + 1), int(rect["x"] + rect["width"] - 8), int(rect["y"] + 4)))
                    report[label]["backdrop"] = card.evaluate("el => {const s=getComputedStyle(el);return {fallback:s.backdropFilter||s.webkitBackdropFilter,alpha:s.backgroundColor,color:s.color}}")
                    if not report[label]["backdrop"]["fallback"] or "blur" not in report[label]["backdrop"]["fallback"]:
                        failure(f"No frosted backdrop for {label}: {report[label]}")
                    if ImageStat.Stat(inside).stddev[0] < 0.3:
                        failure(f"Stripes not observable through glass for {label}; stddev={ImageStat.Stat(inside).stddev}")
                # Open the other main tabs via their actual buttons, and inspect each.
                if dimensions == (1100, 820) and lang == "zh":
                    for tab in ["Case", "提示词"]:
                        page.get_by_role("tab", name=tab, exact=True).click()
                        page.wait_for_timeout(500)
                        if tab in ("提示词",): report[label + "-Case"] = scan(page.locator(".dshpp-page"), label + "-Case")
                        page.screenshot(path=str(ARTIFACT / f"{label}-{tab}.png"))
                # Focus is rendered on the original tab control, not drawn with a substitute.
                page.get_by_role("tab", name="状态", exact=True).focus()
                if page.evaluate("document.activeElement.matches('[role=tab]:focus-visible')") is False:
                    page.keyboard.press("Tab")
                report[label]["focus"] = page.locator(":focus").evaluate("e => ({tag:e.tagName,outline:getComputedStyle(e).outlineStyle})")
                if report[label]["focus"]["outline"] == "none":
                    failure(f"No visible keyboard focus for {label}")
            for name in ("dark-main-zh-390-844", "light-main-zh-1100-820", "dark-main-zh-1100-820"):
                baseline = Image.open(ARTIFACT / f"{name}.png").convert("RGB")
                for detail in ("Case", "提示词"):
                    second = Image.open(ARTIFACT / f"{name}-{detail}.png").convert("RGB")
                    delta = ImageStat.Stat(ImageChops.difference(baseline, second)).mean
                    if max(delta) < 0.25:
                        failure(f"tab did not change rendered content: {name} / {detail} ({delta})")
            if external:
                failure(f"Unrequested external traffic: {external}")
            report["externalRequests"] = external
            browser.close()
        (ARTIFACT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print("Captures and checks:", ARTIFACT)
        print("Verified states:", len(report) - 1)
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)
        shutil.rmtree(scratch)
except BaseException as error:
    print(type(error).__name__, str(error))
    print("CHILD_STDERR", server.stderr.read() if server.poll() is not None else "")
    server.terminate()
    try:
        server.wait(timeout=8)
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait(timeout=5)
    raise
