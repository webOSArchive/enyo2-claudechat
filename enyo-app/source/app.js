// JustType / Universal Search launch handling.
//
// webOS launches the app with PalmSystem.launchParams = {"query": "<text>"}.
// (See appinfo.json: universalSearch.launchParam must be an OBJECT mapping the
// param name to the #{searchTerms} placeholder -- a bare string delivers no
// query.) We read that param string on two occasions:
//   - cold start: the "deviceready" listener (drained in App.RootView.rendered
//                 if the view isn't up yet), plus a fallback read in rendered()
//   - warm start: the Cordova "resume" event -- LunaSysMgr foregrounds the app
//                 via Mojo.stageActivated, which cordova-webos.js surfaces as
//                 "resume". Enyo 2 gets no Mojo/relaunch events of its own.
//
// The view target is published from App.RootView.rendered(), NOT
// App.Application.rendered(): enyo.Application is a ViewController, and only
// Controls receive a rendered() lifecycle callback, so an Application-level
// rendered() override would never run.
var App = App || {};
App._appView = null;        // the RootView, set by App.RootView.rendered()
App._pendingQuery = null;   // a query that arrived before the view existed
App._pendingBookChat = null;// a book-chat handoff that arrived before the view existed
App._lastRaw = null;        // dedupe: raw launchParams string already handled

// webOS URI-encodes the text it substitutes for #{searchTerms} (e.g. spaces
// arrive as %20), so decode it -- tolerantly, since a stray "%" would throw.
function _jtDecode(s) {
    try { return decodeURIComponent(s); }
    catch (e) {
        try { return decodeURI(s); } catch (e2) { return s; }
    }
}

function _jtOnLaunchParams(raw) {
    if (!raw || raw === App._lastRaw) { return; }
    App._lastRaw = raw;

    var lp = null;
    try { lp = JSON.parse(raw); } catch (e) { return; }
    if (!lp) { return; }

    // Book-chat handoff (e.g. from the Papyrus e-reader): distinct from a
    // JustType search. Carries the passage the user is reading as context plus
    // the book's title/author; the input is left empty for the user's question.
    if (lp.mode === "bookchat") {
        var bc = {
            context: _jtDecode(lp.context || ""),
            title:   _jtDecode(lp.title || ""),
            author:  _jtDecode(lp.author || "")
        };
        if (App._appView) { App._appView.handleBookChat(bc); }
        else { App._pendingBookChat = bc; }
        return;
    }

    if (!lp.query) { return; }
    var query = _jtDecode(lp.query);
    if (App._appView) { App._appView.handleJustTypeQuery(query); }
    else { App._pendingQuery = query; }
}

document.addEventListener("deviceready", function() {
    if (window.PalmSystem) { _jtOnLaunchParams(PalmSystem.launchParams); }
}, false);

document.addEventListener("resume", function() {
    if (window.PalmSystem) { _jtOnLaunchParams(PalmSystem.launchParams); }
}, false);

enyo.kind({
    name: "App.Application",
    kind: "enyo.Application",
    view: "App.RootView"
});

enyo.ready(function() {
    new App.Application({name: "app"});
});
