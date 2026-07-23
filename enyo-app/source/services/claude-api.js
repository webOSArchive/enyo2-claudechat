enyo.kind({
    name: "App.ClaudeAPI",
    kind: "enyo.Component",

    API_URL:     "https://api.anthropic.com/v1/messages",
    API_VERSION: "2023-06-01",
    TIMEOUT_MS:  90000,
    // Bounds the pause_turn resume loop (server-side tools can pause the turn
    // when their internal loop hits its limit; we re-send to continue).
    MAX_CONTINUATIONS: 3,

    // Appended to the system prompt whenever the search/fetch tools are on.
    // Keeps the model from searching eagerly: answer from training data first,
    // and offer a search (rather than running one) when live info is needed.
    // Applied on top of the user's own system prompt so it survives edits.
    SEARCH_GUIDANCE: [
        "You have web_search and web_fetch tools available. Prefer to answer from",
        "your own knowledge first, and do not use a tool for things you already",
        "know or that do not depend on current information.",
        "For web_search: only when a question genuinely needs live or recent",
        "information -- news, prices, schedules, events after your training, or",
        "anything the user says is time-sensitive -- do NOT search right away.",
        "Give whatever answer you can from memory, note that you would need to",
        "look it up for the latest, and ask the user whether they would like you",
        "to search; search only after they confirm or explicitly ask.",
        "For web_fetch: if the user's message includes a URL, treat that as an",
        "implicit request to read it -- fetch it directly without asking first."
    ].join(" "),

    // Abort the in-flight request. Its success/error callbacks are suppressed,
    // so the caller can reset its own UI (see ChatView.stopRequest).
    cancel: function() {
        this._cancelled = true;
        if (this._xhr) {
            try { this._xhr.abort(); } catch (e) {}
        }
    },

    // onSuccess(responseText), onError(message)
    sendMessage: function(apiKey, model, messages, systemPrompt, onSuccess, onError) {
        var self = this;
        this._cancelled = false;
        this._xhr = null;

        // Guard against onerror + onreadystatechange both firing for the same
        // failure, and suppress everything once cancel() has been called.
        var settled = false;
        function succeed(text) { if (!settled && !self._cancelled) { settled = true; onSuccess(text); } }
        function fail(msg)     { if (!settled && !self._cancelled) { settled = true; onError(msg); } }

        // Collect only the text blocks from a (possibly multi-block) content
        // array. With the search/fetch tools enabled, content interleaves text,
        // server_tool_use, and *_tool_result blocks -- so the old
        // resp.content[0].text no longer holds the answer.
        function extractText(content) {
            var out = "";
            for (var i = 0; i < content.length; i++) {
                if (content[i] && content[i].type === "text" && content[i].text) {
                    out += content[i].text;
                }
            }
            return out;
        }

        // convoMessages: the message array sent to the API. On a pause_turn we
        //   append the assistant's partial content and re-request to resume.
        // retryOnce: internal flag for the status-0 network retry.
        // continuationsLeft: bounds the pause_turn resume loop.
        // toolsEnabled: when a tool declaration is rejected (400), we retry once
        //   with tools stripped so plain chat still works on any model/server.
        function request(convoMessages, retryOnce, continuationsLeft, toolsEnabled) {
            var payload = {
                model: model,
                max_tokens: 2048,
                messages: convoMessages
            };
            if (toolsEnabled) {
                // Server-side tools -- run on Anthropic's infrastructure, so the
                // device never issues a search/fetch request itself. Basic
                // variants work across all selectable models incl. Haiku.
                payload.tools = [
                    { type: "web_search_20250305", name: "web_search", max_uses: 5 },
                    { type: "web_fetch_20250910",  name: "web_fetch",  max_uses: 5 }
                ];
            }
            // Layer the search-behavior guidance on top of the user's prompt
            // (or use it alone if they've cleared it), so the model offers a
            // search instead of running one eagerly.
            if (systemPrompt) {
                payload.system = systemPrompt + "\n\n" + self.SEARCH_GUIDANCE;
            } else {
                payload.system = self.SEARCH_GUIDANCE;
            }

            var xhr = new XMLHttpRequest();
            self._xhr = xhr;
            xhr.open("POST", self.API_URL, true);
            xhr.setRequestHeader("x-api-key", apiKey);
            xhr.setRequestHeader("anthropic-version", self.API_VERSION);
            xhr.setRequestHeader("content-type", "application/json");
            // Required for direct browser XHR to the Anthropic API (acknowledges exposed key risk)
            xhr.setRequestHeader("anthropic-dangerous-direct-browser-access", "true");
            // web_fetch ships behind a beta flag; harmless if treated as GA.
            if (toolsEnabled) {
                xhr.setRequestHeader("anthropic-beta", "web-fetch-2025-09-10");
            }
            xhr.timeout = self.TIMEOUT_MS;

            // Status 0 on old WebKit often means the connection dropped. Retry
            // once automatically before surfacing an error.
            function retryOrFail() {
                if (self._cancelled) { return; }
                if (!retryOnce) {
                    setTimeout(function() {
                        request(convoMessages, true, continuationsLeft, toolsEnabled);
                    }, 800);
                } else {
                    fail("Network error. Check your connection.");
                }
            }

            xhr.onreadystatechange = function() {
                if (xhr.readyState !== 4) { return; }
                if (self._cancelled) { return; }

                if (xhr.status === 200) {
                    var resp;
                    try {
                        resp = JSON.parse(xhr.responseText);
                    } catch (e) {
                        fail("Failed to parse response: " + e.message);
                        return;
                    }

                    // The search loop can pause mid-turn. Resume by re-sending
                    // with the assistant's partial content appended (do NOT add
                    // a user "continue" message -- the API detects the trailing
                    // tool use and picks up where it left off).
                    if (resp.stop_reason === "pause_turn" && continuationsLeft > 0) {
                        var next = convoMessages.slice();
                        next.push({ role: "assistant", content: resp.content });
                        request(next, false, continuationsLeft - 1, toolsEnabled);
                        return;
                    }

                    var text = extractText(resp.content);
                    if (text) {
                        succeed(text);
                    } else {
                        fail("No text in response.");
                    }
                } else if (xhr.status === 0) {
                    retryOrFail();
                } else {
                    var msg = "API error (" + xhr.status + ")";
                    try {
                        var err = JSON.parse(xhr.responseText);
                        if (err.error && err.error.message) {
                            msg = err.error.message;
                        }
                    } catch (e) {}

                    // If a tool declaration was rejected, retry once without
                    // tools so plain chat still works even where search/fetch
                    // isn't supported.
                    if (xhr.status === 400 && toolsEnabled &&
                        /tool|search|fetch|beta/i.test(msg)) {
                        request(convoMessages, false, continuationsLeft, false);
                        return;
                    }
                    fail(msg);
                }
            };

            xhr.onerror = function() {
                if (self._cancelled) { return; }
                retryOrFail();
            };

            xhr.ontimeout = function() {
                fail("Request timed out after " + (self.TIMEOUT_MS / 1000) + " seconds.");
            };

            xhr.send(JSON.stringify(payload));
        }

        request(messages, false, this.MAX_CONTINUATIONS, true);
    }
});
