// Contenteditable div used as the message input — gives us spellcheck
// replacement support that <input> lacks in webOS WebKit 534.
enyo.kind({
    name: "App.MessageInput",
    tag: "div",
    attributes: {
        contenteditable: "true",
        spellcheck: "true",
        autocorrect: "on",
        autocapitalize: "sentence",
        tabindex: "0"
    },
    getValue: function() {
        var node = this.hasNode();
        if (!node) { return ""; }
        var t = (node.innerText !== undefined) ? node.innerText : node.textContent;
        return t.replace(/\n$/, "");
    },
    setValue: function(val) {
        var node = this.hasNode();
        if (!node) { return; }
        node.innerHTML = "";
        if (val) { node.innerText = val; }
    }
});

// Renders a single chat message bubble (user or assistant)
enyo.kind({
    name: "App.MessageItem",
    classes: "message-item",
    published: {
        message: null
    },
    events: {
        onRetry: ""
    },
    components: [
        {name: "bubble", classes: "message-bubble"},
        {name: "copyBtn", tag: "div", classes: "msg-copy-btn", content: "Copy",
         showing: false, ontap: "copyText"},
        // Shown beside a user bubble only when its reply failed to come back.
        {name: "retryRow", classes: "msg-retry-row", showing: false, components: [
            {name: "retryErr", tag: "span", classes: "msg-retry-err"},
            {name: "retryBtn", tag: "span", classes: "msg-retry-btn",
             content: "Retry", ontap: "retryTapped"}
        ]}
    ],
    create: function() {
        this.inherited(arguments);
        // Re-apply message now that sub-components are guaranteed to exist.
        // In Enyo 2, the published-property change handler may fire before
        // initComponents(), so this ensures the bubble is always populated.
        if (this.message) { this.applyMessage(); }
    },
    messageChanged: function() {
        if (this.message && this.$.bubble) { this.applyMessage(); }
    },
    applyMessage: function() {
        this.$.bubble.setContent(this.message.content);
        if (this.message.role === "user") {
            this.addClass("message-user");
            this.$.bubble.addClass("bubble-user");
            this.$.copyBtn.setShowing(false);
        } else {
            this.addClass("message-assistant");
            this.$.bubble.addClass("bubble-assistant");
            this.$.copyBtn.setShowing(true);
        }
    },
    // Select the bubble text and copy it. Old WebKit may not support
    // execCommand("copy"); if so, the text is left selected so the user can
    // copy it with the system text-selection menu.
    copyText: function() {
        var node = this.$.bubble.hasNode();
        if (!node) { return; }
        try {
            var range = document.createRange();
            range.selectNodeContents(node);
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            var ok = false;
            try { ok = document.execCommand("copy"); } catch (e) {}
            if (ok) {
                sel.removeAllRanges();
                this.$.copyBtn.setContent("Copied");
                var self = this;
                setTimeout(function() {
                    if (self.$.copyBtn && self.$.copyBtn.hasNode()) {
                        self.$.copyBtn.setContent("Copy");
                    }
                }, 1500);
            }
        } catch (e) {}
    },
    showRetry: function(errMsg) {
        if (this.$.retryErr) {
            this.$.retryErr.setContent(errMsg ? ("Failed: " + errMsg) : "Failed");
        }
        this.$.retryRow.setShowing(true);
    },
    hideRetry: function() {
        if (this.$.retryRow) { this.$.retryRow.setShowing(false); }
    },
    retryTapped: function() {
        this.doRetry();
    }
});

// Renders one row in the history list
enyo.kind({
    name: "App.HistoryItem",
    classes: "history-item",
    published: {
        entry: null,
        entryIndex: 0
    },
    events: {
        onSelect: ""
    },
    handlers: {
        ontap: "itemTapped"
    },
    components: [
        {name: "dateLabel",    classes: "history-date"},
        {name: "previewLabel", classes: "history-preview"}
    ],
    create: function() {
        this.inherited(arguments);
        if (this.entry) { this.applyEntry(); }
    },
    entryChanged: function() {
        if (this.entry && this.$.dateLabel) { this.applyEntry(); }
    },
    applyEntry: function() {
        var d = new Date(this.entry.date);
        var months = ["Jan","Feb","Mar","Apr","May","Jun",
                      "Jul","Aug","Sep","Oct","Nov","Dec"];
        var h = d.getHours(), m = d.getMinutes();
        var dateStr = months[d.getMonth()] + " " + d.getDate() + ", " +
                      d.getFullYear() + "  " +
                      h + ":" + (m < 10 ? "0" : "") + m;
        this.$.dateLabel.setContent(dateStr);
        this.$.previewLabel.setContent(this.entry.preview || "(empty)");
    },
    itemTapped: function() {
        this.doSelect({index: this.entryIndex});
    }
});

// Scrollable list of archived conversations
enyo.kind({
    name: "App.HistoryView",
    kind: "enyo.FittableRows",
    classes: "history-view",
    published: {
        conversation: null
    },
    events: {
        onBack: "",
        onLoadConversation: ""
    },
    components: [
        {kind: "onyx.Toolbar", components: [
            {kind: "onyx.Button", content: "< Back", ontap: "goBack"},
            {tag: "span", classes: "toolbar-title", content: "Chat History"}
        ]},
        {kind: "enyo.Scroller", fit: true, horizontal: "hidden",
         components: [
            {name: "historyList", classes: "history-list"},
            {name: "emptyMsg", classes: "history-empty", showing: false,
             content: "No previous conversations yet."}
         ]}
    ],

    rendered: function() {
        this.inherited(arguments);
        this.loadHistory();
    },

    conversationChanged: function() {
        if (this.$.historyList) { this.loadHistory(); }
    },

    loadHistory: function() {
        // Clear previous items
        var children = this.$.historyList.getClientControls();
        for (var i = children.length - 1; i >= 0; i--) {
            children[i].destroy();
        }

        if (!this.conversation) { return; }
        var archived = this.conversation.getArchived();

        if (archived.length === 0) {
            this.$.emptyMsg.setShowing(true);
            return;
        }
        this.$.emptyMsg.setShowing(false);

        for (var j = 0; j < archived.length; j++) {
            var item = this.$.historyList.createComponent({
                kind: "App.HistoryItem",
                entry: archived[j],
                entryIndex: j,
                onSelect: "historySelected"
            }, {owner: this});
            item.render();
        }
    },

    historySelected: function(sender, event) {
        if (this.conversation) {
            this.conversation.resumeArchived(event.index);
        }
        this.doLoadConversation();
    },

    goBack: function() {
        this.doBack();
    }
});

// Settings panel: API key, model, system prompt, conversation management
enyo.kind({
    name: "App.SettingsView",
    kind: "enyo.FittableRows",
    classes: "settings-view",
    published: {
        isFirstRun: false,
        conversation: null  // set by RootView when opening settings
    },
    events: {
        onSaveComplete: "",
        onBack: ""
    },
    components: [
        {kind: "onyx.Toolbar", components: [
            {name: "backBtn", kind: "onyx.Button", content: "< Back", ontap: "goBack"},
            {tag: "span", classes: "toolbar-title", content: "Settings"}
        ]},
        {kind: "enyo.Scroller", fit: true, horizontal: "hidden",
         components: [
            {classes: "settings-body", components: [

                {tag: "div", classes: "settings-section-header", content: "Claude API"},

                {tag: "label", classes: "settings-label", content: "API Key"},
                {name: "apiKeyInput", kind: "onyx.Input", type: "text",
                 placeholder: "sk-ant-api03-...", classes: "settings-input"},

                {tag: "label", classes: "settings-label", content: "Model"},
                {name: "modelSelect", tag: "select", classes: "settings-select"},

                {tag: "label", classes: "settings-label", content: "System Prompt"},
                {name: "systemPromptInput", kind: "enyo.TextArea",
                 placeholder: "Custom instructions for Claude...",
                 classes: "settings-textarea",
                 attributes: {autocorrect: "on", spellcheck: "true", autocapitalize: "sentence"}},

                {name: "saveError", tag: "div",
                 classes: "settings-error", showing: false,
                 content: "API key is required."},

                {kind: "onyx.Button", content: "Save Settings",
                 classes: "btn-primary", ontap: "saveSettings"},

                {tag: "hr", classes: "settings-divider"},

                {tag: "div", classes: "settings-section-header", content: "Conversation"},
                {kind: "onyx.Button", content: "Start New Conversation",
                 classes: "btn-action", ontap: "newConversation"},
                {kind: "onyx.Button", content: "Clear All History",
                 classes: "btn-danger", ontap: "clearHistory"},

                {tag: "hr", classes: "settings-divider"},

                {tag: "div", classes: "settings-about",
                 content: "Claude Chat for webOS  |  webosarchive.org"}
            ]}
        ]}
    ],

    rendered: function() {
        this.inherited(arguments);
        this.loadSettings();
    },

    isFirstRunChanged: function() {
        if (this.$.backBtn) {
            this.$.backBtn.setShowing(!this.isFirstRun);
        }
    },

    loadSettings: function() {
        var creds = new App.Credentials();
        this.$.apiKeyInput.setValue(creds.getApiKey());

        // Populate the select via innerHTML so value attributes are guaranteed correct
        if (this.$.modelSelect.hasNode()) {
            this.$.modelSelect.node.innerHTML =
                '<option value="claude-haiku-4-5-20251001">Haiku \u2014 Fast &amp; efficient</option>' +
                '<option value="claude-sonnet-4-6">Sonnet \u2014 More capable</option>';
            this.$.modelSelect.node.value = creds.getModel();
        }

        this.$.systemPromptInput.setValue(creds.getSystemPrompt());
        this.$.backBtn.setShowing(!this.isFirstRun);
        creds.destroy();
    },

    saveSettings: function() {
        var key = this.$.apiKeyInput.getValue().trim();
        if (!key) {
            this.$.saveError.setShowing(true);
            return;
        }
        this.$.saveError.setShowing(false);

        var creds = new App.Credentials();
        creds.setApiKey(key);
        creds.setModel(
            this.$.modelSelect.hasNode()
                ? this.$.modelSelect.node.value
                : "claude-haiku-4-5-20251001"
        );
        creds.setSystemPrompt(this.$.systemPromptInput.getValue());
        creds.destroy();

        this.doSaveComplete();
    },

    goBack: function() {
        this.doBack();
    },

    newConversation: function() {
        if (this.conversation) {
            this.conversation.newConversation();
        }
        this.doBack();
    },

    clearHistory: function() {
        if (this.conversation) {
            this.conversation.clearAll();
        }
        this.doBack();
    }
});

// Main chat interface
enyo.kind({
    name: "App.ChatView",
    kind: "enyo.FittableRows",
    classes: "chat-view",
    events: {
        onShowSettings: "",
        onShowHistory: ""
    },
    components: [
        {kind: "wosa.updater", name: "updater", onUpdateFound: "handleUpdateFound"},
        {kind: "onyx.Popup", name: "updatePopup", centered: true, modal: true,
         autoDismiss: false, classes: "update-popup", components: [
            {name: "updateMessage", classes: "update-popup-msg", allowHtml: false},
            {kind: "onyx.Button", content: "OK", classes: "update-popup-btn",
             ontap: "closeUpdatePopup"}
        ]},
        {kind: "onyx.Toolbar", components: [
            {tag: "span", classes: "toolbar-title", content: "Claude Chat"},
            {kind: "onyx.Button", content: "Settings",
             classes: "toolbar-btn-right", ontap: "openSettings"},
            {kind: "onyx.Button", content: "New Chat",
             classes: "toolbar-btn-right", ontap: "newChat"},
            {kind: "onyx.Button", content: "History",
             classes: "toolbar-btn-right", ontap: "openHistory"}
        ]},
        {name: "scroller", kind: "enyo.Scroller", fit: true,
         horizontal: "hidden", classes: "chat-scroller",
         components: [
            {name: "messageList", classes: "message-list"},
            {name: "thinkingRow", classes: "message-item message-assistant",
             showing: false,
             components: [
                {classes: "message-bubble bubble-assistant bubble-thinking",
                 content: "Thinking\u2026"}
             ]}
         ]},
        {classes: "input-area", components: [
            {kind: "enyo.FittableColumns", components: [
                {name: "messageInput", kind: "App.MessageInput",
                 fit: true,
                 classes: "message-input"},
                // ondown (not ontap): while the input is focused the VKB is up;
                // the first tap blurs the field and the reflow moves the button
                // out from under the finger, so the composed tap never lands.
                // Acting on press captures the send before that reflow.
                {name: "sendBtn", kind: "onyx.Button", content: "Send",
                 classes: "send-btn", ondown: "sendOrStop"}
            ]}
        ]}
    ],

    sending: false,
    create: function() {
        this.inherited(arguments);
        this.conversation = new App.Conversation({owner: this});
        this.credentials = new App.Credentials({owner: this});
        this.api = new App.ClaudeAPI({owner: this});
    },

    rendered: function() {
        this.inherited(arguments);
        this.refreshMessages();
        var self = this;
        if (typeof device !== "undefined" && device.platform) {
            this.$.updater.CheckForUpdate("Claude Chat");
        } else {
            document.addEventListener("deviceready", function() {
                self.$.updater.CheckForUpdate("Claude Chat");
            }, false);
        }
    },

    handleUpdateFound: function() {
        this.$.updateMessage.setContent(
            "A new version of Claude Chat is available!\n\n" +
            this.$.updater.UpdateMessage + "\n\nVisit App Museum II to update."
        );
        this.$.updatePopup.show();
    },

    closeUpdatePopup: function() {
        this.$.updatePopup.hide();
    },

    // Book context (from a Papyrus-style bookchat handoff) that is layered onto
    // the system prompt for the current conversation. Held in memory only —
    // cleared whenever a different intent starts a new conversation.
    _bookContext: null,

    newChat: function() {
        if (this.sending) { return; }
        this._bookContext = null;
        this.conversation.newConversation();
        this.refreshMessages();
    },

    openHistory: function() {
        this.doShowHistory({conversation: this.conversation});
    },

    openSettings: function() {
        this.doShowSettings({conversation: this.conversation});
    },

    // Rebuild the full message list from conversation (used on load/conversation switch)
    refreshMessages: function() {
        var children = this.$.messageList.getClientControls();
        var i;
        for (i = children.length - 1; i >= 0; i--) {
            children[i].destroy();
        }

        var msgs = this.conversation.getAll();
        for (i = 0; i < msgs.length; i++) {
            // Render each item individually -- the proven-reliable pattern on
            // this WebKit (same as appendMessage). messageList.render() once
            // can fail to repaint after a destroy/recreate across panel
            // switches, leaving a blank list.
            var item = this.$.messageList.createComponent(
                {kind: "App.MessageItem", message: msgs[i], onRetry: "handleMessageRetry"},
                {owner: this}
            );
            item.render();
        }
        this.scrollToBottom();
    },

    // Efficiently append a single new message without rebuilding the whole list
    appendMessage: function(msg) {
        var item = this.$.messageList.createComponent(
            {kind: "App.MessageItem", message: msg, onRetry: "handleMessageRetry"},
            {owner: this}
        );
        item.render();
        this.scrollToBottom();
        return item;
    },

    scrollToBottom: function() {
        var self = this;
        setTimeout(function() {
            self.$.scroller.scrollToBottom();
        }, 60);
    },

    // Delivered from JustType: start a fresh conversation (a JustType query is
    // a new intent, not a continuation of whatever was last open), then send.
    handleJustTypeQuery: function(query) {
        if (!this.credentials.hasApiKey()) { return; }
        if (this.sending) { this.stopRequest(); }
        this._bookContext = null;   // a search is a fresh intent, not a book chat
        this.conversation.newConversation();
        this.refreshMessages();
        this.$.messageInput.setValue(query);
        this.sendMessage();
    },

    // Delivered from a bookchat handoff (e.g. Papyrus "Discuss in Claude...").
    // Unlike a JustType query we do NOT auto-send: the passage is attached as
    // hidden context (see _dispatch) and the user types their own question. We
    // show a small visual cue so the empty chat is clearly "primed" with a book.
    handleBookChat: function(bc) {
        if (this.sending) { this.stopRequest(); }
        this.conversation.newConversation();
        this._bookContext = (bc && bc.context) ? bc : null;

        var who = (bc && bc.title)
            ? ('"' + bc.title + '"' + (bc.author ? (" by " + bc.author) : ""))
            : "this book";
        // Persist the intro as a real assistant message so it survives refreshes
        // (e.g. after visiting History) and becomes the conversation's history
        // preview. It is stripped from the API window by getApiMessages() — a
        // leading assistant turn would be rejected — so the model never sees it.
        this.conversation.addMessage("assistant",
            "Let's talk about " + who +
            ". Ask me anything about the page you're reading.");
        this.refreshMessages();
        this.$.messageInput.setValue("");

        // No key yet: route to setup. The context stays in memory for after.
        if (!this.credentials.hasApiKey()) {
            this.doShowSettings({conversation: this.conversation});
        }
    },

    sendMessage: function() {
        if (this.sending) { return; }

        var text = this.$.messageInput.getValue().trim();
        if (!text) { return; }

        if (!this.credentials.hasApiKey()) {
            this.doShowSettings({conversation: this.conversation});
            return;
        }

        // Commit the user turn immediately to storage and display
        this.conversation.addMessage("user", text);
        this.$.messageInput.setValue("");
        this.appendMessage({role: "user", content: text});

        this._dispatch();
    },

    // Shared request path for sendMessage() and retry: fire the current
    // conversation window at the API and render the reply. While it's in
    // flight the Send button becomes a Stop button.
    _dispatch: function() {
        this._clearRetries();
        this.sending = true;
        this.$.sendBtn.setContent("Stop");
        this.$.thinkingRow.setShowing(true);
        this.scrollToBottom();

        // Layer the book passage (if any) onto the user's system prompt for this
        // conversation, without touching their saved prompt.
        var systemPrompt = this.credentials.getSystemPrompt();
        if (this._bookContext && this._bookContext.context) {
            systemPrompt = this._composeBookSystemPrompt(systemPrompt, this._bookContext);
        }

        var self = this;
        this.api.sendMessage(
            this.credentials.getApiKey(),
            this.credentials.getModel(),
            this.conversation.getApiMessages(),
            systemPrompt,
            function(responseText) {
                self.conversation.addMessage("assistant", responseText);
                self.$.thinkingRow.setShowing(false);
                self.appendMessage({role: "assistant", content: responseText});
                self._finishSend();
            },
            function(errMsg) {
                self.$.thinkingRow.setShowing(false);
                self._finishSend();
                // No reply came back -- offer a retry beside the user's bubble
                // instead of dropping an error message into the transcript.
                var item = self._lastUserItem();
                if (item) { item.showRetry(errMsg); }
                self.scrollToBottom();
            }
        );
    },

    _finishSend: function() {
        this.sending = false;
        this.$.sendBtn.setContent("Send");
    },

    // Build the effective system prompt for a book chat: the user's own prompt
    // (if any) followed by the passage as context. Kept out of the visible
    // transcript and never written to the saved system prompt.
    _composeBookSystemPrompt: function(base, bc) {
        var title  = bc.title ? ("“" + bc.title + "”") : "a book";
        var author = bc.author ? (" by " + bc.author) : "";
        var preamble =
            "The user is reading " + title + author + " and wants to discuss or " +
            "ask questions about it. Below is the passage they are currently " +
            "reading (the previous page, the current page, and the next page). " +
            "Use it as the context for this conversation; if they refer to " +
            "\"this page\", \"here\", or \"this part\", they mean this passage.\n\n" +
            "--- BEGIN PASSAGE ---\n" + bc.context + "\n--- END PASSAGE ---";
        return base ? (base + "\n\n" + preamble) : preamble;
    },

    // Tapped on the "Retry" beside a failed user message -- re-send the turn.
    handleMessageRetry: function() {
        if (this.sending) { return; }
        this._dispatch();
    },

    // Hide any retry affordances currently showing on message bubbles.
    _clearRetries: function() {
        var children = this.$.messageList.getClientControls();
        for (var i = 0; i < children.length; i++) {
            if (children[i].hideRetry) { children[i].hideRetry(); }
        }
    },

    // The most recent user message bubble (whose reply may have failed).
    _lastUserItem: function() {
        var children = this.$.messageList.getClientControls();
        for (var i = children.length - 1; i >= 0; i--) {
            var m = children[i].message;
            if (m && m.role === "user") { return children[i]; }
        }
        return null;
    },

    // Send button doubles as Stop while a request is in flight.
    // We listen on "down" (not "tap") so a single press works while the VKB is
    // up -- but old WebKit emits a ghost duplicate press (touchstart then an
    // emulated mousedown ~300ms later). Without this guard the first press
    // sends and the ghost press immediately taps Stop, cancelling the request.
    sendOrStop: function() {
        var now = (new Date()).getTime();
        if (this._lastSendDown && (now - this._lastSendDown) < 500) { return; }
        this._lastSendDown = now;

        if (this.sending) { this.stopRequest(); }
        else { this.sendMessage(); }
    },

    stopRequest: function() {
        if (!this.sending) { return; }
        this.api.cancel();
        this.$.thinkingRow.setShowing(false);
        this._finishSend();
    }
});

// Top-level container: routes between chat, settings, and history panels
enyo.kind({
    name: "App.RootView",
    kind: "enyo.Panels",
    arrangerKind: "CardArranger",
    draggable: false,
    fit: true,
    components: [
        {name: "chatView",     kind: "App.ChatView",
         onShowSettings: "showSettings", onShowHistory: "showHistory"},
        {name: "settingsView", kind: "App.SettingsView",
         onSaveComplete: "returnToChat", onBack: "returnToChat"},
        {name: "historyView",  kind: "App.HistoryView",
         onBack: "returnToChat", onLoadConversation: "returnToChat"}
    ],

    rendered: function() {
        this.inherited(arguments);

        // JustType launch bridge. enyo.Application (a ViewController) never
        // fires rendered(), so we wire it here -- RootView is a Control, so
        // this genuinely runs. Publish the view and drain any query the launch
        // handler stashed before the view existed.
        App._appView = this;
        if (App._pendingQuery) {
            var q = App._pendingQuery;
            App._pendingQuery = null;
            this.handleJustTypeQuery(q);
        }
        if (App._pendingBookChat) {
            var bc = App._pendingBookChat;
            App._pendingBookChat = null;
            this.handleBookChat(bc);
        }
        // Cold-launch params may already be set (deduped against deviceready).
        if (window.PalmSystem) {
            _jtOnLaunchParams(PalmSystem.launchParams);
        }

        // FittableRows needs a resize after first paint to compute heights.
        setTimeout(function() {
            enyo.dispatch(window, {type: "resize"});
        }, 150);

        var creds = new App.Credentials();
        if (!creds.hasApiKey()) {
            this.$.settingsView.setIsFirstRun(true);
            this.$.settingsView.loadSettings();
            this.setIndex(1);
        }
        creds.destroy();
    },

    showSettings: function(sender, event) {
        this.$.settingsView.setConversation(event.conversation);
        this.$.settingsView.setIsFirstRun(false);
        this.$.settingsView.loadSettings();
        this.setIndex(1);
    },

    showHistory: function(sender, event) {
        this.$.historyView.setConversation(event.conversation);
        this.$.historyView.loadHistory();
        this.setIndex(2);
    },

    returnToChat: function() {
        this.setIndex(0);
        this.$.chatView.refreshMessages();
        // CardArranger can leave the chat card's FittableRows scroller
        // collapsed after switching away and back; nudge a relayout.
        setTimeout(function() {
            enyo.dispatch(window, {type: "resize"});
        }, 0);
    },

    handleJustTypeQuery: function(query) {
        this.setIndex(0);
        this.$.chatView.handleJustTypeQuery(query);
    },

    handleBookChat: function(bc) {
        this.setIndex(0);
        this.$.chatView.handleBookChat(bc);
    }
});
