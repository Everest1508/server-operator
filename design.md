# Server Operator — Design System Specification

This document details the complete design system, CSS-first Tailwind configuration, layout paradigms, typography, dynamic animations, scrollbars, z-index hierarchies, and component styling patterns for Server Operator.

---

## 1. Principles

What the app takes from the tools it was measured against, and why:

| Principle | From | In Serop |
|---|---|---|
| Panels tile, they do not overlap | Blender's "non-overlapping" rule; Figma took floating panels back out of UI3 because they slowed people down | Everything docks. Floating is a choice, never the default |
| The layout belongs to the task | Resolve pages, Qt Creator modes, Blender workspaces | Workspaces, Ctrl+1 to Ctrl+9 |
| Every action has one name and one handler | VS Code, JetBrains | The command registry feeds menus, shortcuts and the palette |
| Select, then act | Blender, Unity, Godot | The Inspector describes the selection, and can be pinned |
| The same key means one thing per place | Unity's shortcut contexts | Scopes, with conflicts shown in Settings > Keyboard |
| Undo beats asking | | Files go to the trash with Undo. Production servers still ask |

## 2. Tokens (`src/index.css`)

**Surfaces**, darkest to lightest, always solid hex:

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg-activity` | `#141518` | `#dfe1e6` | Frame: title, status, tab strips |
| `bg-primary` | `#1a1c1f` | `#ffffff` | Work area: editor, tables, terminal |
| `bg-secondary` | `#202226` | `#f3f4f6` | Side panels, toolbars, the front tab |
| `bg-tertiary` | `#2c2f35` | `#e3e5ea` | Hover, pressed, raised |
| `border` | `#33363d` | `#cdd0d7` | One 1px line between regions |

**Text:** `text-primary` content, `text-secondary` labels, `text-muted` hints. **Accent:** `accent` for text, icons and focus; `--accent-fill` behind white text. **Status:** `success`, `warning`, `error`; `--danger-fill` behind white text. Never use colour alone: pair it with a word, letter or icon.

**Type:** Inter for the interface, JetBrains Mono for paths, code and output. 12px everywhere, 13px for titles, 600 for headings. Sentence case.

**Density:** `--spacing` sets every padding, gap and control size. Compact is 0.225rem, Comfortable 0.25rem.

**Radius:** 3 to 6px. **Shadow:** only for things that float (menus, dialogs, toasts).

**Sizes:** title 34, workspace bar 32, tabs 28, inspector row 28, menu row 25, tree row 22, status bar 23. Icons 12 to 15px in panels and 18px in the activity bar, stroke 1.75. Controls are at least 22px high, and small ones get a larger click area.

## 3. States

| State | Look |
|---|---|
| Hover | `bg-tertiary` |
| Selected | Accent at about 24%, grey when the panel is not active |
| Keyboard focus | 2px accent ring. A field in a framed box lights the frame, not the field |
| Active panel | Accent line on its tab |
| Disabled | Muted text, still readable |
| Invalid | Red border and a sentence under the field. The value is not saved |
| Loading | Spinner in place. Never a blank panel |

**Buttons, fields and dropdowns** share heights: 24px in bars and rows, 26px in forms and dialogs. Medium weight, 4px corners, no shadow. At most one filled (primary) button per view; the rest are neutral with a border. In a tab strip or toolbar use icon buttons with a tooltip. An empty area lists commands with their shortcuts (`CommandList`), not big buttons.

## 4. Motion

90 to 150ms, for menus, folding and hover. Nothing moves the layout by itself. `prefers-reduced-motion` turns it all off.

## 5. Accessibility

Everything works from the keyboard: F6 moves between panels, Alt or F10 opens the menu bar, and each drag has a menu or shortcut that does the same. Menus, trees and lists use one tab stop with arrow keys. `prefers-contrast` strengthens the borders.

---

## 6. Marketing Website (`website/`)

The public site (`index.html`, `changelog.html`) is separate from the app and follows the **BeForth Design System V2**, not the app theme above. It is plain HTML, one stylesheet (`styles.css`) and two small scripts, with no build step. Preview it with the `website` entry in `.claude/launch.json` (`python3 -m http.server 4173 -d website`).

### Colour (seven tokens, one accent)

| Token | Hex | Use |
|---|---|---|
| `--paper` | `#F2F7F9` | Page canvas |
| `--bone` | `#D6E7F1` | Alternate section background, flat fills inside drawings |
| `--ink` | `#231F20` | Body text, dark code panels, line work |
| `--ash` | `#5F6571` | Secondary text only (AA contrast) |
| `--signal` | `#1C75BC` | The single accent: primary action, key words, "connected" parts of drawings |
| `--wave` | `#75BAE6` | Accent on dark surfaces only (code-panel prompts) |
| `--signal-deep` | `#165B93` | Hover for `signal` |

Separate with `bone` and 1px rules (`ink` at 12%). Cards are `.feature-card`/`.download-card`/`.release-card`: 1px border, white fill, square corners. Pills and avatars are the only rounded elements.

### Type
**Plus Jakarta Sans** for everything, **JetBrains Mono** for code and doodle labels. A metric-matched `Plus Jakarta Fallback` face stops layout shift while the web font loads. Headings are left aligned: hero `clamp(2rem, 5.6vw, 4.25rem)` / 800, section titles `clamp(1.7rem, 4vw, 3.2rem)` / 700. Buttons are sentence case, 15px, semibold; hover is a colour change.

### Page rules
Skip link first, exactly one `<main id="main-content">` and one `<h1>` per page, real lists, visible focus. Titles stay at 60 characters or fewer, descriptions at 160 or fewer.

### Doodles
Inline SVG, `aria-hidden="true"`, hand-drawn wobble from the shared `#sketch` / `#sketch-md` filters (defined once per page in a hidden SVG after `<body>`). Classes: `.l` ink line, `.a` signal line, `.b` bone fill, `.w` white fill, `.k` ink dot, `.s` signal dot, `.t` mono label, `.pkt` travelling packet. No gradients or shadows. Each drawing shows only what its own section says and is never reused.

| Where | Subject |
|---|---|
| Hero | Laptop connected over SSH (padlock) to three servers, a container box with a deploy arrow, a "deploy" tick |
| Feature cards | 12 icons: key, folder, editor, container, log scroll, deploy arrow, terminal, relay hops to a server (Proxy & Tor), assist bubble, config sliders, laptop, microphone |
| Tech | Stack of React, Electron, Monaco · xterm.js and ssh2 with a connecting arrow |
| Shortcuts | `.server-operator` folder with `deploy.serop`, `ops.serop`, `custom.serop`, and a pencil |
| Downloads | Laptop, monitor and terminal window, each with a download arrow |
| Changelog | A page of ticked entries |

### Motion (overrides the BeForth "static drawings" rule)
All motion lives in `draw.js` and the end of `styles.css`, and is disabled under `prefers-reduced-motion` (the hero packets are removed).

*   **Draw-in on scroll:** strokes draw one after another (`stroke-dashoffset` with `pathLength="1"`), then fills and labels fade in. Plays once per drawing.
*   **Live hero:** packets travel the connections (SMIL `animateMotion`), server LEDs and the terminal cursor blink.
*   **Hero entrance:** heading, lead and buttons rise in with a stagger.
*   **Scroll reveal:** cards, titles, code panels and pills fade up with a stagger. Elements already on screen at load are left alone.
*   **Hover:** cards lift with a signal border and a tilting icon, nav links get a sliding underline, buttons press down 1px, tech pills fill with signal.
*   **Navigation:** a 2px signal progress bar at the top, a scroll-spy highlight on the nav link for the section in view, and a darker nav border once scrolled.

### Honesty
No invented facts, numbers, clients or reviews. Everything on the page comes from the app, `LICENSE`, `package.json` or the in-app changelog (`src/components/changelogData.ts`, the source for `changelog.html` and "What's New"). The site credits BeForth in the footer and in the structured data.

### Search and answer engines
`index.html` and `changelog.html` carry a canonical URL on `https://server-operator-zeta.vercel.app`, Open Graph and Twitter tags, and JSON-LD (`WebSite`, `WebPage`, `SoftwareApplication`, `Organization`, `FAQPage` on the home page; `CollectionPage` and `BreadcrumbList` on the changelog). The visible FAQ section must match the `FAQPage` markup, so change them together. Also: `robots.txt`, `sitemap.xml`, `llms.txt` and `logo.png`. **A new page needs a `<link rel="canonical">`, its own JSON-LD and an entry in `sitemap.xml` and `llms.txt`.**

### Releasing
When a version ships, add its entry to `src/components/changelogData.ts` and to `website/changelog.html`, update "What's New" and the footer badge in `index.html`, and bump `softwareVersion` in the home page JSON-LD. The release workflow takes the codename for the release title from `changelogData.ts`.
