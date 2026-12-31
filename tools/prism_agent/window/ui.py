"""Prism's look for the agent's window, in tkinter.

tkinter comes with Python and is already in the agent, so the window needs nothing
installed. Its native buttons ignore colours on macOS, so buttons here are labels that
draw themselves. Colours and spacing are the plugin's own (kicad_plugin/prism_theme.py).
"""

from __future__ import annotations

import logging
import queue
import sys
import threading
import tkinter as tk
from tkinter import font as tkfont

from kicad_plugin import prism_theme as th

from .. import dialogs

log = logging.getLogger(__name__)

pal: dict[str, str] = {}
_fonts: dict[str, tkfont.Font] = {}
_scale = 1.0
_busy = False


def start(title: str) -> tk.Tk:
    """Open the root window and read the colours, fonts and scale of this screen."""
    global _scale
    if sys.platform == "win32":
        import ctypes

        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except (AttributeError, OSError):
            pass  # already set, or an older Windows: the window is only blurry
    root = tk.Tk(className="Prism")
    root.withdraw()
    root.title(title)
    _scale = 1.0 if sys.platform == "darwin" else max(1.0, root.winfo_fpixels("1i") / 96)
    pal.update(th.palette(dark=dialogs._prefers_dark()))

    base = tkfont.nametofont("TkDefaultFont").actual()
    families = set(tkfont.families(root))
    mono = next((name for name in ("SF Mono", "Menlo", "Consolas", "DejaVu Sans Mono") if name in families), "TkFixedFont")
    size = 13 if sys.platform == "darwin" else 9
    for name, options in {
        "body": {},
        "bold": {"weight": "bold"},
        "title": {"weight": "bold", "size": size + 3},
        "mono": {"family": mono},
    }.items():
        _fonts[name] = tkfont.Font(root, **{"family": base["family"], "size": size, **options})
    root.configure(bg=pal["background"])
    root.report_callback_exception = _report
    return root


def _report(kind, value, trace) -> None:
    """An error in a button must not reach stderr: KiCad would show it as a warning."""
    if kind is not Closed:
        log.error("the window failed", exc_info=(kind, value, trace))


def px(size: int) -> int:
    return round(size * _scale)


def font(name: str = "body") -> tkfont.Font:
    return _fonts[name]


def mix(a: str, b: str, amount: float) -> str:
    return "#" + "".join(
        f"{round(x + (y - x) * amount):02x}" for x, y in zip(th.hex_to_rgb(a), th.hex_to_rgb(b), strict=True)
    )


# -- pieces -------------------------------------------------------------------


def label(parent, text: str, tone: str = "foreground", style: str = "body", wrap: bool = False) -> tk.Label:
    out = tk.Label(parent, text=text, bg=parent["bg"], fg=pal[tone], font=font(style), justify="left", anchor="w")
    if wrap:
        out.bind("<Configure>", lambda event: out.configure(wraplength=event.width))
    return out


def button(parent, text: str, command, kind: str = "secondary", enabled: bool = True, hint: str = "") -> tk.Label:
    """kind: primary, secondary, ghost, or danger for what cannot be undone."""
    surface = parent["bg"]
    fill, over, colour, border = {
        "primary": (pal["primary"], mix(pal["primary"], pal["foreground"], 0.12), pal["primary_fg"], pal["primary"]),
        "secondary": (pal["muted"], mix(pal["muted"], pal["foreground"], 0.1), pal["foreground"], pal["border"]),
        "ghost": (surface, pal["accent"], pal["muted_fg"], surface),
        "danger": (surface, mix(pal["destructive"], surface, 0.85), pal["destructive"], surface),
    }[kind]
    if not enabled:
        fill, colour, border = pal["muted"], pal["muted_fg"], pal["muted"]
    out = tk.Label(
        parent, text=text, bg=fill, fg=colour, font=font(), padx=px(10), pady=px(5),
        highlightthickness=1, highlightbackground=border, highlightcolor=pal["foreground"],
    )
    if hint:
        tip(out, hint)
    if not enabled:
        return out

    def run(_event=None):
        if not _busy:
            command()
        return "break"  # Return on a button must not also reach the window's own Return

    out.configure(takefocus=1, cursor="hand2")
    out.bind("<Enter>", lambda _e: out.configure(bg=over), add="+")
    out.bind("<Leave>", lambda _e: out.configure(bg=fill), add="+")
    for event in ("<Button-1>", "<Return>", "<space>"):
        out.bind(event, run)
    return out


def badge(parent, text: str, tone: str = "muted", command=None, hint: str = "") -> tk.Label:
    accent = pal["muted_fg"] if tone == "muted" else pal[tone]
    fill = pal["muted"] if tone == "muted" else mix(parent["bg"], accent, 0.18)
    out = tk.Label(parent, text=text, bg=fill, fg=accent, font=font(), padx=px(8), pady=px(2))
    if hint:
        tip(out, hint)
    if command:
        _clickable(out, command, lambda on: out.configure(bg=mix(fill, accent, 0.15) if on else fill))
    return out


def link(parent, text: str, command, hint: str = "", tone: str = "foreground") -> tk.Label:
    out = label(parent, text, tone)
    if hint:
        tip(out, hint)
    _clickable(out, command, lambda on: out.configure(fg=pal["primary"] if on else pal[tone]))
    return out


def _clickable(widget, command, hover) -> None:
    widget.configure(cursor="hand2")
    widget.bind("<Enter>", lambda _e: hover(True), add="+")
    widget.bind("<Leave>", lambda _e: hover(False), add="+")
    widget.bind("<Button-1>", lambda _e: None if _busy else command())


def row(parent, gap: int = 0) -> tk.Frame:
    out = tk.Frame(parent, bg=parent["bg"])
    out.pack(fill="x", pady=(px(gap), 0))
    return out


def rule(parent) -> None:
    tk.Frame(parent, bg=pal["border"], height=1).pack(fill="x", pady=px(th.SP_MD))


def card(parent, title: str = "") -> tk.Frame:
    """A bordered section. Pack into what it returns."""
    border = tk.Frame(parent, bg=pal["card"], highlightthickness=1, highlightbackground=pal["border"])
    border.pack(fill="x", pady=(0, px(th.SP_MD)))
    body = tk.Frame(border, bg=pal["card"])
    body.pack(fill="both", padx=px(th.CARD_PADDING), pady=px(th.CARD_PADDING))
    if title:
        label(body, title.upper(), "muted_fg", "bold").pack(fill="x", pady=(0, px(th.SP_SM)))
    return body


def entry(parent, variable: tk.StringVar, secret: bool = False) -> tk.Entry:
    out = tk.Entry(
        parent, textvariable=variable, font=font(), show="•" if secret else "", relief="flat",
        bg=pal["muted"], fg=pal["foreground"], insertbackground=pal["foreground"],
        selectbackground=pal["primary"], selectforeground=pal["primary_fg"],
        highlightthickness=1, highlightbackground=pal["border"], highlightcolor=pal["primary"],
    )
    return out


def listbox(parent, rows: list[str], height: int) -> tk.Listbox:
    out = tk.Listbox(
        parent, height=height, font=font(), relief="flat", activestyle="none", exportselection=False,
        bg=pal["muted"], fg=pal["foreground"], highlightthickness=1, highlightbackground=pal["border"],
        highlightcolor=pal["primary"], selectbackground=pal["primary"], selectforeground=pal["primary_fg"],
    )
    out.insert("end", *rows)
    return out


def check(parent, text: str, variable: tk.BooleanVar) -> tk.Frame:
    """The web's checkbox: a square that fills blue."""
    out = tk.Frame(parent, bg=parent["bg"], cursor="hand2")
    side = px(16)
    box = tk.Canvas(out, width=side, height=side, bg=parent["bg"], highlightthickness=1,
                    highlightbackground=parent["bg"], highlightcolor=pal["foreground"], takefocus=1)
    box.pack(side="left", padx=(0, px(8)))
    words = label(out, text)
    words.pack(side="left")

    def draw(*_args):
        box.delete("all")
        on = variable.get()
        box.create_rectangle(1, 1, side, side, outline=pal["primary"], fill=pal["primary"] if on else parent["bg"])
        if on:
            points = [side * part for part in (0.27, 0.54, 0.44, 0.72, 0.77, 0.32)]
            box.create_line(*points, fill=pal["primary_fg"], width=px(2))

    def flip(_event):
        variable.set(not variable.get())
        draw()

    for widget in (box, words):
        widget.bind("<Button-1>", flip)
    box.bind("<space>", flip)
    draw()
    return out


def tip(widget, text: str) -> None:
    """Show `text` while the pointer rests on `widget`."""
    state: dict = {"job": None, "window": None}

    def show():
        window = state["window"] = tk.Toplevel(widget, bg=pal["border"])
        window.wm_overrideredirect(True)
        window.attributes("-topmost", True)
        tk.Label(window, text=text, bg=pal["muted"], fg=pal["foreground"], font=font(), justify="left",
                 padx=px(8), pady=px(4), wraplength=px(420)).pack(padx=1, pady=1)
        window.geometry(f"+{widget.winfo_pointerx() + px(12)}+{widget.winfo_pointery() + px(16)}")

    def enter(_event):
        state["job"] = widget.after(500, show)

    def leave(_event):
        if state["job"]:
            widget.after_cancel(state["job"])
        if state["window"]:
            state["window"].destroy()
        state.update(job=None, window=None)

    widget.bind("<Enter>", enter, add="+")
    for event in ("<Leave>", "<Button-1>", "<Destroy>"):
        widget.bind(event, leave, add="+")


class Scroll(tk.Frame):
    """A body that scrolls. Build a new page, then show it: the old one stays until then."""

    def __init__(self, parent):
        super().__init__(parent, bg=parent["bg"])
        self.canvas = tk.Canvas(self, bg=parent["bg"], highlightthickness=0, bd=0)
        self.bar = tk.Canvas(self, width=px(6), bg=parent["bg"], highlightthickness=0, bd=0)
        self.bar.pack(side="right", fill="y")
        self.canvas.pack(side="left", fill="both", expand=True)
        self.canvas.configure(yscrollcommand=self._draw_bar)
        self.page: tk.Frame | None = None
        self.item = None
        self.canvas.bind("<Configure>", self._fit)
        self.bar.bind("<B1-Motion>", self._drag)
        self.bar.bind("<Button-1>", self._drag)
        window = self.winfo_toplevel()
        window.bind("<MouseWheel>", self._wheel, add="+")
        for event, step in (("<Button-4>", -3), ("<Button-5>", 3)):
            window.bind(event, lambda _e, step=step: self._move(step), add="+")

    def new_page(self) -> tk.Frame:
        return tk.Frame(self.canvas, bg=self["bg"])

    def show(self, page: tk.Frame) -> None:
        at = self.canvas.yview()[0]
        old, old_item, self.page = self.page, self.item, page
        self.item = self.canvas.create_window(0, 0, anchor="nw", window=page)
        page.bind("<Configure>", lambda _e: self._fit())
        self._fit()
        self.update_idletasks()
        if old is not None:
            self.canvas.delete(old_item)
            old.destroy()
        self.canvas.yview_moveto(at)

    def _fit(self, _event=None) -> None:
        if self.page is None:
            return
        self.canvas.itemconfigure(self.item, width=self.canvas.winfo_width() - px(6))
        self.canvas.configure(scrollregion=(0, 0, 0, self.page.winfo_reqheight()))

    def _overflows(self) -> bool:
        return self.page is not None and self.page.winfo_reqheight() > self.canvas.winfo_height()

    def _move(self, lines: int) -> None:
        if self._overflows():
            self.canvas.yview_scroll(lines * px(12), "units")

    def _wheel(self, event) -> None:
        # Windows reports 120 for each notch, macOS a small number of lines.
        self._move(-int(event.delta / 40) if abs(event.delta) >= 40 else -event.delta)

    def _drag(self, event) -> None:
        first, last = self.canvas.yview()
        self.canvas.yview_moveto(event.y / max(1, self.bar.winfo_height()) - (last - first) / 2)

    def _draw_bar(self, first, last) -> None:
        self.bar.delete("all")
        first, last, height = float(first), float(last), self.bar.winfo_height()
        if last - first < 1:
            self.bar.create_rectangle(
                px(1), first * height, px(5), last * height, width=0, fill=mix(pal["background"], pal["muted_fg"], 0.5)
            )


# -- waiting ------------------------------------------------------------------


class Closed(Exception):
    """The window was closed while something was running."""


def busy() -> bool:
    return _busy


def wait(widget, work, cancelled=lambda: False):
    """Run `work` on a thread and return its result, while the window keeps drawing.

    Clicks do nothing meanwhile, so what the caller does next still sees the state it
    started from. Returns None when `cancelled()` turns true first.
    """
    global _busy
    answers: queue.SimpleQueue = queue.SimpleQueue()

    def run():
        try:
            answers.put((work(), None))
        except Exception as exc:  # noqa: BLE001 - raised again below, on the UI thread
            answers.put((None, exc))

    was_busy, _busy = _busy, True
    root = widget.nametowidget(".")
    try:
        root.configure(cursor="watch")
        threading.Thread(target=run, daemon=True).start()
        while not cancelled():
            root.update()
            try:
                result, error = answers.get(timeout=0.02)
            except queue.Empty:
                continue
            if error:
                raise error
            return result
        return None
    except tk.TclError as exc:
        raise Closed from exc
    finally:
        _busy = was_busy
        try:
            root.configure(cursor="")
        except tk.TclError:
            pass


# -- questions ----------------------------------------------------------------


class Sheet(tk.Toplevel):
    """A window in front of its parent. Close it with `close(result)`."""

    def __init__(self, parent, title: str):
        super().__init__(parent, bg=pal["background"])
        self.withdraw()
        self.title(title)
        self.result = None
        self.parent = parent
        self.protocol("WM_DELETE_WINDOW", self.close)
        self.bind("<Escape>", lambda _e: self.close())

    def close(self, result=None) -> None:
        if not _busy:
            self.result = result
            self.destroy()

    def open(self, focus=None) -> None:
        """Place it over the parent and show it."""
        self.update_idletasks()
        parent = self.parent.winfo_toplevel()
        x = parent.winfo_rootx() + (parent.winfo_width() - self.winfo_reqwidth()) // 2
        y = parent.winfo_rooty() + max(0, (parent.winfo_height() - self.winfo_reqheight()) // 3)
        self.geometry(f"+{max(0, x)}+{max(0, y)}")
        self.transient(parent)
        dialogs.dark_title_bar(self)
        self.deiconify()
        self.wait_visibility()
        self.grab_set()
        (focus or self).focus_set()

    def run(self, focus=None):
        """Show it, wait for the answer and return it."""
        self.open(focus)
        self.parent.wait_window(self)
        return self.result


def _question(parent, title: str, message: str, buttons, text=None, choices=()):
    """buttons: (label, value, kind), the first one is also Return unless it destroys."""
    sheet = Sheet(parent, title)
    sheet.resizable(False, False)
    body = tk.Frame(sheet, bg=pal["background"])
    body.pack(padx=px(th.SP_LG), pady=px(th.SP_LG))
    words = label(body, message)
    words.configure(wraplength=px(400))
    words.pack(fill="x")
    focus = None
    if text is not None:
        focus = entry(body, text)
        focus.configure(width=52)
        focus.pack(fill="x", pady=(px(th.SP_MD), 0), ipady=px(5))
    picked = None
    if choices:
        focus = picked = listbox(body, list(choices), min(len(choices), 12))
        picked.configure(width=max(52, min(90, max(map(len, choices)))))
        picked.selection_set(0)
        picked.pack(fill="x", pady=(px(th.SP_MD), 0))

    def answer(value):
        if value and picked is not None:
            chosen = picked.curselection()
            value = chosen[0] if chosen else None
        sheet.close(value)

    line = row(body, th.SP_LG)
    made = []
    for text_, value, kind in buttons:
        made.append(button(line, text_, lambda value=value: answer(value), kind))
        made[-1].pack(side="left", padx=(0, px(th.SP_SM)))
    first = buttons[0]
    if first[2] != "danger":
        sheet.bind("<Return>", lambda _e: answer(first[1]))
    if picked is not None:
        picked.bind("<Double-Button-1>", lambda _e: answer(first[1]))
    return sheet.run(focus or made[-1 if first[2] == "danger" else 0])


def tell(parent, message: str, title: str = "Prism") -> None:
    _question(parent, title, message, [("OK", True, "primary")])


def ask(parent, message: str, title: str, yes: str, danger: bool = False) -> bool:
    kind = "danger" if danger else "primary"
    return _question(parent, title, message, [(yes, True, kind), ("Cancel", False, "ghost")]) is True


def ask_text(parent, message: str, title: str, yes: str = "OK") -> str | None:
    """None when cancelled. An empty answer is an answer."""
    text = tk.StringVar(parent)
    done = _question(parent, title, message, [(yes, True, "primary"), ("Cancel", False, "ghost")], text=text)
    return text.get().strip() if done else None


def ask_choice(parent, message: str, title: str, choices, yes: str = "OK") -> int | None:
    return _question(parent, title, message, [(yes, True, "primary"), ("Cancel", None, "ghost")], choices=choices)
