"""Build the screenshot capture pages from the real side panel markup."""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
source = (root / "sidepanel" / "sidepanel.html").read_text(encoding="utf-8")

html = source.replace('href="styles.css"', 'href="../sidepanel/styles.css"')
html = html.replace(
    '<script type="module" src="main.js"></script>',
    '<script src="mock-chrome.js"></script>\n'
    '  <script type="module" src="../sidepanel/main.js"></script>\n'
    '  <script>\n'
    '    setTimeout(() => {\n'
    '      const mode = new URLSearchParams(location.search).get("mode");\n'
    '      if (mode && mode !== "today" && mode !== "celebration") {\n'
    '        document.querySelector(`[data-tab="${mode}"]`)?.click();\n'
    '      }\n'
    '    }, 500);\n'
    '  </script>',
)

(root / "store-assets" / "panel.html").write_text(html, encoding="utf-8")
print("Wrote store-assets/panel.html")
