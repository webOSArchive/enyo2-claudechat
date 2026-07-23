# Getting JustType (Universal Search) to work in an Enyo 2 + Cordova webOS app

This documents how "Ask Claude" from webOS **Just Type** launches this app with
the typed query and delivers it to the chat — and the two independent bugs that
made it silently fail for a long time. If you're wiring Just Type into another
Enyo 2 / Cordova (`cordova-webos`) app, this is the short version of a long
debugging session.

## TL;DR

Two things both have to be right, and each failed independently:

1. **`appinfo.json` — `launchParam` must be an object with a placeholder token**,
   not a bare string. Otherwise webOS registers the provider (it appears in the
   Just Type list) but has nowhere to substitute the typed text, so tapping it
   does nothing useful and the app never receives a query.

2. **The delivery code must run from a real lifecycle callback.**
   `enyo.Application` is a `ViewController`, and **only Controls receive a
   `rendered()` callback** — so an `App.Application.rendered()` override *never
   runs*. Our launch handler was publishing the view target from there, so the
   target was always `null` and every delivered query was stashed and dropped.

Fix #1 makes webOS deliver the query. Fix #2 makes the app catch it. You need
both — with only one, it looks like "nothing happens."

## Fix 1 — appinfo.json

Wrong (registers, but delivers no query):

```json
"universalSearch": {
    "search": {
        "displayName": "Ask Claude",
        "url": "org.webosarchive.claudechat",
        "launchParam": "query"
    }
}
```

Right:

```json
"universalSearch": {
    "search": {
        "displayName": "Ask Claude",
        "url": "org.webosarchive.claudechat",
        "launchParam": {
            "query": "#{searchTerms}"
        }
    }
}
```

- `"search"` **is** the correct provider type for launching an app with the
  typed text (an earlier theory that `"search"` is only for URL-template search
  engines was wrong).
- `url` is the **app id** to launch.
- `launchParam` is an **object** mapping each launch-param key to a template.
  `#{searchTerms}` is the placeholder webOS replaces with the typed text.
- Result: webOS launches the app with `PalmSystem.launchParams` set to the JSON
  string `{"query":"<typed text>"}`.

Reference apps that use this exact shape: `webos-metube` (flat, like ours) and
the HP App Catalog `com.palm.app.enyo-findapps` (nests it under a `common`
scene-routing object because it is multi-scene).

The provider is registered at **install** time, so reinstall after changing it.

## Fix 2 — catch the params from a callback that actually fires

`PalmSystem.launchParams` is the framework-agnostic source of truth; webOS
always sets it. The trap is *where* you read it and *where* you publish the
delivery target.

### The dead-callback trap

```js
// DOES NOT WORK: enyo.Application never calls rendered().
enyo.kind({
    name: "App.Application",
    kind: "enyo.Application",
    rendered: function () {   // never invoked
        App._appView = this.view;
        // ...drain pending query...
    }
});
```

`enyo.Application` extends `enyo.ViewController`, which renders its *view* but
does not give the controller a `rendered()` lifecycle call. Confirm it yourself:
`grep -rn rendered enyo/source/kernel/ViewController.js
enyo/source/kernel/Application.js` returns nothing;
`enyo/source/dom/Control.js` is the only place `child.rendered()` is called.

### Wire the bridge from the RootView instead

`App.RootView` is a Control (here an `enyo.Panels`), so **its** `rendered()`
runs. Publish the view target and drain any stashed query there:

```js
// views.js -- App.RootView
rendered: function () {
    this.inherited(arguments);
    App._appView = this;                 // publish the real target
    if (App._pendingQuery) {             // drain anything caught pre-render
        var q = App._pendingQuery;
        App._pendingQuery = null;
        this.handleJustTypeQuery(q);
    }
    if (window.PalmSystem) {             // cold-launch fallback read
        _jtOnLaunchParams(PalmSystem.launchParams);
    }
    // ...rest of rendered()...
}
```

### Cold vs. warm launch

`app.js` reads `PalmSystem.launchParams` on two occasions (deduped by the raw
string so the same launch isn't processed twice):

- **Cold start** (app not running): the `deviceready` listener reads the params.
  If the view isn't up yet the query is stashed in `App._pendingQuery` and
  drained by `RootView.rendered()` (which also does a fallback read of its own).
- **Warm start** (app already running): there are **no Mojo/relaunch events** in
  Enyo 2. Instead, LunaSysMgr foregrounds the app via `Mojo.stageActivated`,
  which `cordova-webos.js` surfaces as a Cordova **`resume`** document event. We
  listen for `resume` and re-read `PalmSystem.launchParams`.

```js
// app.js
function _jtOnLaunchParams(raw) {
    if (!raw || raw === App._lastRaw) { return; }   // dedupe
    App._lastRaw = raw;
    var lp = null;
    try { lp = JSON.parse(raw); } catch (e) { return; }
    if (!lp || !lp.query) { return; }
    var query = _jtDecode(lp.query);                  // webOS URI-encodes searchTerms
    if (App._appView) { App._appView.handleJustTypeQuery(query); }
    else { App._pendingQuery = query; }               // caught before view -> drain in rendered()
}

document.addEventListener("deviceready", function () {
    if (window.PalmSystem) { _jtOnLaunchParams(PalmSystem.launchParams); }
}, false);

document.addEventListener("resume", function () {
    if (window.PalmSystem) { _jtOnLaunchParams(PalmSystem.launchParams); }
}, false);
```

## Things that turned out NOT to matter

- **Chaining `window.Mojo.relaunch`.** `cordova-webos.js` defines it, but for
  this Enyo 2 app LunaSysMgr doesn't drive the query through it — the `resume`
  event is the warm-start hook. (The relaunch chain was also fragile: cordova
  installs its handler by plain assignment inside its own `deviceready`, so a
  naive chain could be clobbered by listener ordering.)

## Gotcha: the query is URI-encoded

webOS URI-encodes the text it substitutes for `#{searchTerms}`, so a Just Type
query of `who are you` arrives as `who%20are%20you`. Decode it before use
(`_jtDecode` above wraps `decodeURIComponent` with a `decodeURI`/raw fallback so
a stray `%` can't throw). This is *not* MeTube-specific — MeTube `decodeURI`s
for the same reason; it applies whether or not the app launches via a URL.

## Testing checklist

1. `./build.sh webos install` (reinstall re-registers the provider).
2. **Warm:** app already open → Just Type → "Ask Claude" → app foregrounds and
   sends the query.
3. **Cold:** swipe-close the card → Just Type → "Ask Claude" → app launches and
   sends the query.

If it appears in the Just Type list but tapping does nothing → suspect Fix 1
(`launchParam` shape). If it launches/foregrounds but no query is sent → suspect
Fix 2 (delivery target never published, or reading params from the wrong hook).
