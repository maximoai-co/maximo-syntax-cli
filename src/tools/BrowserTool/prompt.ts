export const BROWSER_TOOL_NAME = 'Browser'

export const BROWSER_TOOL_PROMPT = `Drive a real Chrome browser: open pages, read them, click, type, fill forms, and check your own web apps. Sign-ins persist between sessions in the browser's own profile.

Pages come back as a compact outline, not HTML or screenshots: headings, text, and one line per control with a ref, e.g.
  e12 button "Save"
  e15 textbox "Email" value="ann@x.com" focused
Use refs to act: {action: "click", ref: "e12"}. After every action you get only what changed ("+" new, "~" changed, "-" gone); a navigation returns the new page in full. Refs stay valid until the page navigates.

Actions:
- open {url, new_tab?}: go to a URL (https:// is added if missing)
- snapshot {full?}: the page outline again; full: true shows the whole page instead of a budgeted window
- click {ref}
- type {ref, text, submit?, append?}: replaces the field's text (append: true keeps it); submit: true presses Enter after
- select {ref, value}: pick an option of a <select> by value or visible text
- press {key}: Enter, Tab, Escape, ArrowDown, Backspace, PageDown, or combos like "Meta+a" / "Control+Enter"
- scroll {direction?: "down"|"up", amount?: screens, ref?}: scroll the page, or bring ref into view
- back
- wait {text?, ms?}: wait for text to appear (default up to 10s), or for ms
- text {ref?}: the readable text of the page or of one element (for reading articles, tables, results)
- screenshot {full?}: a JPEG of the viewport (or whole page); only when layout or visuals matter
- eval {expression}: run JavaScript in the page and return the JSON result
- tabs {tab?}: list tabs, or switch to one by id
- close {tab?}: close a tab, or the whole browser

Tips: prefer snapshot/text over screenshot (far fewer tokens). Refs stay valid until the page navigates, so send all of one page's actions in a single turn: a whole form (every type, select and click, then submit) goes out as parallel Browser calls, which run in order. Wait for a result only when your next step depends on what it shows. Inside the Code tool, browser.click({ref: "e12"}) and friends chain many steps in one turn. Never type passwords, card numbers or other secrets; ask the user to sign in themselves in the visible browser (MAXIMO_SYNTAX_BROWSER_HEADLESS=0).`
