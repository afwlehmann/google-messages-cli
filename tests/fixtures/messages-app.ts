/**
 * A tiny offline stand-in for https://messages.google.com/web/conversations whose DOM follows
 * the assumptions in `src/Selectors.ts`. It is served through Playwright request routing, so
 * nothing ever touches the network.
 *
 * Behaviour (all configurable through `FixtureOptions`):
 *  - conversation list with lazy loading (next page when the list is scrolled to its end),
 *  - message thread with lazy loading of older history (when scrolled to the top),
 *  - per-item options menu -> Delete -> confirm dialog, right-click menu on message rows,
 *  - search box whose results REPLACE the conversation list,
 *  - the "Use here" dialog, a QR/sign-in page, a redirect to accounts.google.com, a blank page.
 *
 * Layout constraints that make lazy loading work: the list pane is 200px high with 70px items
 * (use `listPageSize >= 3`), the thread pane is 200px high with 60px rows
 * (use `historyPageSize >= 4`), so that a page always overflows its scroll container.
 */
import type { BrowserContext, Route } from "playwright-core"

export interface FixtureMessage {
  /** Stable id, defaults to `<conversationId>-m<position>`. */
  readonly id?: string
  readonly outgoing?: boolean
  readonly sender?: string
  readonly text: string
  readonly time?: string
}

export interface FixtureConversation {
  /** An empty id renders a link without conversation id (the parser must drop it). */
  readonly id: string
  readonly name: string
  readonly snippet?: string
  readonly timestamp?: string
  readonly unread?: boolean
  /** Oldest first. */
  readonly messages?: ReadonlyArray<FixtureMessage>
}

/**
 * What the delete confirmation really does:
 *  - `honest`: removes exactly the target,
 *  - `also-deletes-next`: removes the target AND its neighbour (the bug the safety net catches),
 *  - `does-nothing`: confirms but removes nothing.
 */
export type DeleteBehavior = "honest" | "also-deletes-next" | "does-nothing"

/**
 *  - `paired`: the app,
 *  - `signed-out-redirect`: /web/* redirects to accounts.google.com,
 *  - `welcome`: /web/* redirects to /web/welcome, the live unpaired page (2026-12: a sign-in
 *    anchor inside `mw-welcome-page-container`, no legacy QR container),
 *  - `qr`: the old QR pairing screen on the messages URL,
 *  - `blank`: neither list nor sign-in indicators (stale selectors).
 */
export type AppMode = "paired" | "signed-out-redirect" | "welcome" | "qr" | "blank"

export interface FixtureOptions {
  readonly conversations: ReadonlyArray<FixtureConversation>
  readonly mode?: AppMode
  /** Show the "Use Google Messages for web here?" dialog. */
  readonly useHere?: boolean
  /**
   * Like real Google: the list container renders at once but stays empty, and the "Use here"
   * dialog only appears after this delay (requires `useHere`).
   */
  readonly useHereDelayMs?: number
  /** Google's own error banner (e.g. phone offline): shown instead of any conversation rows. */
  readonly errorBanner?: string
  /**
   * Do not render the conversation list container at all (the real page can be stuck before
   * it mounts, e.g. while the connection is down).
   */
  readonly hideList?: boolean
  /** Conversations per lazily loaded page; default: all at once. */
  readonly listPageSize?: number
  /** Delay before a requested list page appears. */
  readonly listLoadDelayMs?: number
  /** Messages per lazily loaded page (newest first); default: all at once. */
  readonly historyPageSize?: number
  readonly historyLoadDelayMs?: number
  readonly deleteBehavior?: DeleteBehavior
  /** `does-nothing`: the send button is accepted but no message appears (broken UI). */
  readonly sendBehavior?: "honest" | "does-nothing"
  /** What the new-chat page offers after a number is typed: that number, or some other contact. */
  readonly newChatOffers?: "typed" | "other"
}

interface PageMessage {
  readonly id: string
  readonly outgoing: boolean
  readonly sender: string
  readonly text: string
  readonly time: string
}

interface PageConversation {
  readonly id: string
  readonly name: string
  readonly snippet: string
  readonly timestamp: string
  readonly unread: boolean
  messages: PageMessage[]
}

interface PageConfig {
  readonly conversations: ReadonlyArray<PageConversation>
  readonly mode: AppMode
  readonly useHere: boolean
  readonly useHereDelayMs: number
  readonly errorBanner: string
  readonly hideList: boolean
  readonly listPageSize: number
  readonly listLoadDelayMs: number
  readonly historyPageSize: number
  readonly historyLoadDelayMs: number
  readonly deleteBehavior: DeleteBehavior
  readonly sendBehavior: "honest" | "does-nothing"
  readonly newChatOffers: "typed" | "other"
}

/** What the fixture "server" saw, for assertions. */
export interface AppState {
  conversations: PageConversation[]
  useHereClicks: number
  deletedConversationIds: string[]
  deletedMessageIds: string[]
  sent: { conversationId: string; text: string }[]
  /** First messages to new chats, by the recipient number the page was given. */
  sentNew: { number: string; text: string }[]
}

const STYLE = `
html,body{margin:0;height:100%;overflow:hidden;font:14px sans-serif}
[hidden]{display:none !important}
.toolbar{position:absolute;left:0;top:0;height:50px}
mws-conversations-list{display:block;position:absolute;left:0;top:50px;width:320px;height:200px;overflow:auto}
mws-conversation-list-item{display:block;position:relative;height:70px;box-sizing:border-box;border-bottom:1px solid #ccc}
mws-conversation-list-item a{display:block;height:100%;padding:6px;color:inherit;text-decoration:none;overflow:hidden}
mws-conversation-list-item button.options{position:absolute;right:4px;top:4px;visibility:hidden}
mws-conversation-list-item:hover button.options{visibility:visible}
h3.name{margin:0;font-size:14px}
[data-e2e-conversation-snippet],mws-relative-timestamp,.sender-name{display:block;font-size:12px}
mws-bottom-anchored{display:block;position:absolute;left:340px;top:50px;width:600px;height:200px;overflow:auto;overflow-anchor:none}
mws-message-wrapper{display:block;height:60px;box-sizing:border-box;padding:4px;border-bottom:1px solid #eee;overflow:hidden}
mws-message-wrapper{position:relative}
mws-message-wrapper.outgoing{text-align:right;background:#e8f0fe}
mws-message-wrapper button.msg-menu{position:absolute;right:4px;top:2px;visibility:hidden}
mws-message-wrapper:hover button.msg-menu{visibility:visible}
mws-message-compose{display:block;position:absolute;left:340px;top:260px;width:600px}
mws-message-compose div[contenteditable]{min-height:24px;border:1px solid #888}
mws-text-message-part{display:block}
[role=menu]{position:fixed;background:#fff;border:1px solid #888;z-index:20;width:160px}
[role=menuitem]{padding:8px;cursor:pointer}
mat-dialog-container,mws-dialog.use-here{display:block;position:fixed;left:200px;top:100px;width:360px;z-index:30;background:#fff;border:1px solid #000;padding:12px}
mw-qr-code{display:block;width:200px;height:200px}
`

/** In-page behaviour. Plain ES2020 without backticks or backslashes (embedded in a TS string). */
const SCRIPT = `
(function () {
  var cfg = JSON.parse(document.getElementById("cfg").textContent);
  var convs = cfg.errorBanner ? [] : cfg.conversations;
  if (cfg.errorBanner) document.getElementById("app").appendChild(h("mw-error-banner", { text: cfg.errorBanner }));
  var parts = location.pathname.split("/");
  var currentId = parts[1] === "web" && parts[2] === "conversations" && parts[3] ? decodeURIComponent(parts[3]) : null;
  var app = document.getElementById("app");

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }
  function post(action, body) {
    return fetch("/__api/" + action, { method: "POST", body: JSON.stringify(body) });
  }
  function closeOverlays() {
    document.querySelectorAll("[role=menu], .delete-dialog").forEach(function (n) { n.remove(); });
  }
  function showMenu(x, y, firstLabel, onDelete, kind) {
    closeOverlays();
    var del = h("button", { role: "menuitem", text: "Delete" });
    del.setAttribute(kind === "message" ? "data-e2e-message-action-delete" : "data-e2e-conversation-delete", "");
    var menu = h("div", { role: "menu" }, [h("div", { role: "menuitem", text: firstLabel }), del]);
    menu.style.left = Math.max(0, Math.min(x, window.innerWidth - 170)) + "px";
    menu.style.top = Math.max(0, Math.min(y, window.innerHeight - 100)) + "px";
    del.onclick = function () { closeOverlays(); onDelete(); };
    document.body.appendChild(menu);
  }
  function confirmDialog(title, onConfirm) {
    closeOverlays();
    var cancel = h("button", { text: "Cancel" });
    var ok = h("button", { "data-e2e-action-button-confirm": "", text: "Move to trash" });
    var d = h("mat-dialog-container", { role: "dialog", class: "delete-dialog" }, [h("mws-dialog", {}, [h("h2", { text: title }), cancel, ok])]);
    cancel.onclick = closeOverlays;
    ok.onclick = function () { closeOverlays(); onConfirm(); };
    document.body.appendChild(d);
  }
  function victims(arr, idx) {
    if (idx < 0 || cfg.deleteBehavior === "does-nothing") return [];
    if (cfg.deleteBehavior === "also-deletes-next") return [arr[idx], arr[idx + 1] || arr[idx - 1]].filter(Boolean);
    return [arr[idx]];
  }

  /* ---- toolbar + search ---- */
  var searching = false;
  var input = h("input", { "aria-label": "Search messages", type: "text" });
  var box = h("mws-search-box", { hidden: "" }, [input]);
  var searchBtn = h("button", { "aria-label": "Search", text: "Search" });
  searchBtn.onclick = function () { box.hidden = false; input.focus(); };
  input.onkeydown = function (e) { if (e.key === "Enter") search(input.value); };
  app.appendChild(h("div", { class: "toolbar" }, [searchBtn, box]));

  /* ---- conversation list ---- */
  var list = h("mws-conversations-list");
  if (!cfg.hideList) app.appendChild(list);
  loadMore();
  var loadingList = false;
  function item(c, snippet, timestamp, withMenu) {
    var link = h("a", { class: "list-item", href: "/web/conversations/" + c.id, "data-e2e-is-unread": String(withMenu && c.unread) }, [
      h("h2", { class: "name" }, [h("span", { "data-e2e-conversation-name": "", text: c.name })]),
      h("div", { "data-e2e-conversation-snippet": "", text: snippet }),
      h("mws-relative-timestamp", { text: timestamp }),
    ]);
    var el = h("mws-conversation-list-item", { "data-id": c.id }, [link]);
    if (withMenu) {
      var btn = h("button", { class: "options", "data-e2e-conversation-list-item-menu": "", "aria-label": "More options for " + c.name, text: "..." });
      btn.onclick = function () {
        var r = btn.getBoundingClientRect();
        showMenu(r.left, r.bottom, "Archive", function () {
          confirmDialog("Delete conversation?", function () { removeConversation(c.id); });
        });
      };
      el.appendChild(btn);
    }
    return el;
  }
  function loadMore() {
    var start = list.children.length;
    convs.slice(start, start + cfg.listPageSize).forEach(function (c) {
      list.appendChild(item(c, c.snippet, c.timestamp, true));
    });
  }
  list.onscroll = function () {
    if (searching || loadingList || list.children.length >= convs.length) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2) {
      loadingList = true;
      setTimeout(function () { loadMore(); loadingList = false; }, cfg.listLoadDelayMs);
    }
  };
  function removeConversation(id) {
    var gone = victims(convs, convs.findIndex(function (c) { return c.id === id; })).map(function (c) { return c.id; });
    if (!gone.length) return;
    post("delete-conversations", { ids: gone }).then(function () {
      gone.forEach(function (g) {
        var i = convs.findIndex(function (c) { return c.id === g; });
        if (i >= 0) convs.splice(i, 1);
        var n = list.querySelector('[data-id="' + g + '"]');
        if (n) n.remove();
      });
    });
  }
  function search(q) {
    searching = true;
    list.innerHTML = "";
    var needle = q.toLowerCase();
    convs.forEach(function (c) {
      c.messages.forEach(function (m) {
        if (m.text.toLowerCase().indexOf(needle) >= 0) list.appendChild(item(c, m.text, m.time, false));
      });
    });
  }

  /* ---- message thread ---- */
  function renderThread(c) {
    var msgs = c.messages;
    var loaded = Math.min(msgs.length, cfg.historyPageSize);
    var loading = false;
    var thread = h("mws-bottom-anchored", { class: "content-container" });
    function row(m) {
      var kids = [];
      if (!m.outgoing && m.sender) kids.push(h("span", { class: "sender-name", text: m.sender }));
      kids.push(
        h("mws-text-message-part", {}, [
          h("mws-message-part-content", { class: m.outgoing ? "outgoing" : "incoming", text: m.text }),
        ]),
      );
      kids.push(h("mws-relative-timestamp", { text: m.time }));
      var r = h("mws-message-wrapper", { "data-id": m.id, class: m.outgoing ? "outgoing" : "incoming" }, kids);
      var menuBtn = h("button", { class: "msg-menu", "data-e2e-message-action-menu": "", "aria-label": "Message options", text: "..." });
      menuBtn.onclick = function () {
        var b = menuBtn.getBoundingClientRect();
        showMenu(b.left, b.bottom, "Copy text", function () {
          confirmDialog("Delete message?", function () { removeMessage(m.id); });
        }, "message");
      };
      r.appendChild(menuBtn);
      return r;
    }
    function removeMessage(id) {
      var gone = victims(msgs, msgs.findIndex(function (m) { return m.id === id; })).map(function (m) { return m.id; });
      if (!gone.length) return;
      post("delete-messages", { ids: gone }).then(function () {
        gone.forEach(function (g) {
          var i = msgs.findIndex(function (m) { return m.id === g; });
          if (i >= 0) msgs.splice(i, 1);
          var n = thread.querySelector('[data-id="' + g + '"]');
          if (n) { n.remove(); loaded -= 1; }
        });
      });
    }
    msgs.slice(msgs.length - loaded).forEach(function (m) { thread.appendChild(row(m)); });
    app.appendChild(thread);
    var input = h("div", { contenteditable: "true", role: "textbox", "data-e2e-message-input-box": "", "aria-label": "Type a message" });
    var send = h("button", { "data-e2e-send-text-button": "", "aria-label": "Send message", text: "Send", disabled: "" });
    input.oninput = function () {
      if (input.textContent.trim() === "") send.setAttribute("disabled", ""); else send.removeAttribute("disabled");
    };
    send.onclick = function () {
      var text = input.textContent;
      post("send", { id: c.id, text: text }).then(function () {
        if (cfg.sendBehavior === "does-nothing") return;
        var m = { id: c.id + "-sent" + msgs.length, outgoing: true, sender: "", text: text, time: "now" };
        msgs.push(m);
        thread.appendChild(row(m));
        loaded += 1;
        thread.scrollTop = thread.scrollHeight;
        input.textContent = "";
        send.setAttribute("disabled", "");
      });
    };
    app.appendChild(h("mws-message-compose", { "data-e2e-message-input": "" }, [input, send]));
    thread.scrollTop = thread.scrollHeight;
    thread.onscroll = function () {
      if (loading || loaded >= msgs.length || thread.scrollTop > 2) return;
      loading = true;
      setTimeout(function () {
        var before = thread.scrollHeight;
        var end = msgs.length - loaded;
        var start = Math.max(0, end - cfg.historyPageSize);
        var frag = document.createDocumentFragment();
        msgs.slice(start, end).forEach(function (m) { frag.appendChild(row(m)); });
        thread.insertBefore(frag, thread.firstChild);
        loaded += end - start;
        thread.scrollTop += thread.scrollHeight - before;
        loading = false;
      }, cfg.historyLoadDelayMs);
    };
  }
  var current = convs.find(function (c) { return c.id === currentId; });
  if (current) renderThread(current);

  /* ---- new chat: /web/conversations/new ---- */
  function renderNew() {
    var box = h("mw-new-conversation-container");
    var input = h("input", { type: "text", "data-e2e-contact-input": "", "aria-label": "Type a name, phone number, or email" });
    var sendTo = null;
    box.appendChild(input);
    input.oninput = function () {
      if (sendTo) { sendTo.remove(); sendTo = null; }
      var typed = input.value.trim();
      if (typed === "") return;
      var offered = cfg.newChatOffers === "other" ? "+49 30 99999999 (someone else)" : typed;
      sendTo = h("button", { "data-e2e-send-to-button": "", text: "Send to " + offered });
      sendTo.onclick = function () {
        var number = typed;
        sendTo.remove();
        var area = h("mws-message-compose", {});
        var box2 = h("div", { contenteditable: "true", role: "textbox", "data-e2e-message-input-box": "", "aria-label": "Type a message" });
        var send = h("button", { "data-e2e-send-text-button": "", text: "Send", disabled: "" });
        var thread = h("mws-bottom-anchored", { class: "content-container" });
        box2.oninput = function () {
          if (box2.textContent.trim() === "") send.setAttribute("disabled", ""); else send.removeAttribute("disabled");
        };
        send.onclick = function () {
          var text = box2.textContent;
          post("send-new", { number: number, text: text }).then(function () {
            if (cfg.sendBehavior === "does-nothing") return;
            thread.appendChild(h("mws-message-wrapper", { class: "outgoing" }, [
              h("mws-text-message-part", {}, [h("mws-message-part-content", { class: "outgoing", text: text })]),
              h("mws-relative-timestamp", { text: "now" }),
            ]));
            box2.textContent = "";
            send.setAttribute("disabled", "");
          });
        };
        area.appendChild(box2);
        area.appendChild(send);
        app.appendChild(thread);
        app.appendChild(area);
      };
      box.appendChild(sendTo);
    };
    app.appendChild(box);
  }
  if (parts[3] === "new") renderNew();

  /* ---- "Use here" ---- */
  if (cfg.useHere) {
    var useHere = h("button", { text: "Use here" });
    var dialog = h("mws-dialog", { role: "dialog", class: "use-here" }, [
      h("p", { text: "Use Google Messages for web here?" }),
      h("button", { text: "Cancel" }),
      useHere,
    ]);
    useHere.onclick = function () { post("use-here", {}).then(function () { dialog.remove(); list.style.visibility = ""; }); };
    if (cfg.useHereDelayMs > 0) {
      list.style.visibility = "hidden";
      setTimeout(function () { document.body.appendChild(dialog); }, cfg.useHereDelayMs);
    } else {
      document.body.appendChild(dialog);
    }
  }
})();
`

/** Serialise for a `<script type="application/json">` element (no `</script>` break-out). */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c")

/** The HTML document served for `https://messages.google.com/web/conversations[/<id>]`. */
export const renderMessagesApp = (config: PageConfig): string => {
  const head = `<!doctype html><html><head><meta charset="utf-8"><title>Messages for web</title><style>${STYLE}</style></head>`
  switch (config.mode) {
    case "qr":
      return `${head}<body><mw-authentication-container><mw-qr-code>Scan with your phone</mw-qr-code></mw-authentication-container></body></html>`
    case "blank":
      return `${head}<body><div id="spinner">Loading...</div></body></html>`
    case "paired":
    case "signed-out-redirect":
    case "welcome":
      return (
        `${head}<body><div id="app"></div>` +
        `<script id="cfg" type="application/json">${safeJson(config)}</script>` +
        `<script>${SCRIPT}</script></body></html>`
      )
  }
}

export const SIGN_IN_HTML =
  "<!doctype html><html><head><title>Sign in - Google Accounts</title></head><body><h1>Sign in</h1></body></html>"

/** The live unpaired page (2026-12): sign-in anchor in `mw-welcome-page-container`, no QR. */
export const WELCOME_HTML =
  "<!doctype html><html><head><title>Google Messages for web</title></head><body><mw-app>" +
  "<mw-bootstrap></mw-bootstrap><mw-welcome-page-container><mw-branded-header>" +
  '<a href="https://accounts.google.com/v3/signin/identifier">Sign in with Google</a>' +
  "</mw-branded-header></mw-welcome-page-container></mw-app></body></html>"

export interface MessagesApp {
  readonly state: AppState
  /** Route messages.google.com and accounts.google.com on `context`; everything else is blocked. */
  readonly install: (context: BrowserContext) => Promise<void>
}

const normalise = (c: FixtureConversation): PageConversation => ({
  id: c.id,
  name: c.name,
  snippet: c.snippet ?? `last message of ${c.name}`,
  timestamp: c.timestamp ?? "10:00",
  unread: c.unread ?? false,
  messages: (c.messages ?? []).map((m, i) => ({
    id: m.id ?? `${c.id}-m${i}`,
    outgoing: m.outgoing ?? false,
    sender: m.sender ?? c.name,
    text: m.text,
    time: m.time ?? "09:00",
  })),
})

const idsOf = (body: unknown): string[] =>
  typeof body === "object" && body !== null && "ids" in body && Array.isArray(body.ids)
    ? body.ids.filter((x): x is string => typeof x === "string")
    : []

const sendNewBody = (body: unknown): { number: string; text: string } =>
  typeof body === "object" &&
  body !== null &&
  "number" in body &&
  typeof body.number === "string" &&
  "text" in body &&
  typeof body.text === "string"
    ? { number: body.number, text: body.text }
    : { number: "", text: "" }

const sendBody = (body: unknown): { id: string; text: string } =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  "text" in body &&
  typeof body.text === "string"
    ? { id: body.id, text: body.text }
    : { id: "", text: "" }

export const createMessagesApp = (options: FixtureOptions): MessagesApp => {
  const state: AppState = {
    conversations: options.conversations.map(normalise),
    useHereClicks: 0,
    deletedConversationIds: [],
    deletedMessageIds: [],
    sent: [],
    sentNew: [],
  }
  const mode = options.mode ?? "paired"
  const config = (): PageConfig => ({
    conversations: state.conversations,
    mode,
    useHere: options.useHere ?? false,
    useHereDelayMs: options.useHereDelayMs ?? 0,
    errorBanner: options.errorBanner ?? "",
    hideList: options.hideList ?? false,
    listPageSize: options.listPageSize ?? Math.max(1, state.conversations.length),
    listLoadDelayMs: options.listLoadDelayMs ?? 0,
    historyPageSize: options.historyPageSize ?? 1_000_000,
    historyLoadDelayMs: options.historyLoadDelayMs ?? 0,
    deleteBehavior: options.deleteBehavior ?? "honest",
    sendBehavior: options.sendBehavior ?? "honest",
    newChatOffers: options.newChatOffers ?? "typed",
  })

  const api = (route: Route, action: string) => {
    const body: unknown = route.request().postDataJSON()
    const ids = idsOf(body)
    switch (action) {
      case "delete-conversations":
        state.deletedConversationIds.push(...ids)
        state.conversations = state.conversations.filter((c) => !ids.includes(c.id))
        break
      case "delete-messages":
        state.deletedMessageIds.push(...ids)
        state.conversations.forEach((c) => {
          c.messages = c.messages.filter((m) => !ids.includes(m.id))
        })
        break
      case "send": {
        const { id, text } = sendBody(body)
        state.sent.push({ conversationId: id, text })
        if (options.sendBehavior !== "does-nothing") {
          const target = state.conversations.find((c) => c.id === id)
          target?.messages.push({
            id: `${id}-sent${target.messages.length}`,
            outgoing: true,
            sender: "",
            text,
            time: "now",
          })
        }
        break
      }
      case "send-new": {
        const { number, text } = sendNewBody(body)
        state.sentNew.push({ number, text })
        break
      }
      case "use-here":
        state.useHereClicks += 1
        break
    }
    return route.fulfill({ status: 204 })
  }

  const messagesHandler = (route: Route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.startsWith("/__api/")) return api(route, pathname.slice("/__api/".length))
    if (mode === "welcome") {
      // The live shape: the app URL redirects to /web/welcome, which shows the sign-in anchor.
      if (pathname === "/web/welcome")
        return route.fulfill({ contentType: "text/html", body: WELCOME_HTML })
      if (pathname.startsWith("/web/conversations"))
        return route.fulfill({
          contentType: "text/html",
          body: '<script>location.replace("/web/welcome?redirectUrl=%2Fconversations")</script>',
        })
    }
    if (pathname !== "/web/conversations" && !pathname.startsWith("/web/conversations/"))
      return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" })
    if (mode === "signed-out-redirect")
      // A scripted redirect: Playwright's fulfill() with a 30x status hangs navigations.
      return route.fulfill({
        contentType: "text/html",
        body: `<script>location.replace("https://accounts.google.com/v3/signin/identifier")</script>`,
      })
    return route.fulfill({ contentType: "text/html", body: renderMessagesApp(config()) })
  }

  return {
    state,
    install: async (context) => {
      // Later routes win: block everything first, then open up the two fixture origins.
      await context.route("**/*", (route) => route.abort())
      await context.route("https://accounts.google.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: SIGN_IN_HTML }),
      )
      await context.route("https://messages.google.com/**", messagesHandler)
    },
  }
}
