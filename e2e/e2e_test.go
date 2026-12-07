// End-to-end tests: the real hermes-better-ui server (and, in the browser test, the real built UI)
// against mockhermes, which speaks Hermes' wire protocol.
package e2e

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"hermes-better-ui/internal/hermes"
	"hermes-better-ui/internal/mockhermes"
	"hermes-better-ui/internal/server"
	"hermes-better-ui/web"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/chromedp/chromedp"
	"github.com/coder/websocket"
)

// start runs hermes-better-ui (and mockhermes, if withMock) and returns hermes-better-ui's URL,
// HERMES_HOME and the mock.
func start(t *testing.T, withMock bool) (string, string, *mockhermes.Mock) {
	t.Helper()
	// Unix socket paths are capped at ~104 bytes on macOS; t.TempDir() can exceed it.
	home, err := os.MkdirTemp("/tmp", "hermes-better-ui-e2e-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(home) })
	var m *mockhermes.Mock
	if withMock {
		m = startMock(t, home)
	}
	base := os.Getenv("HERMES_UI_BASE")
	handler, err := server.New(hermes.Control{Home: home}, web.Dist(), base)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv.URL + strings.TrimSuffix(base, "/"), home, m
}

func startMock(t *testing.T, home string) *mockhermes.Mock {
	t.Helper()
	m, err := mockhermes.Start(mockhermes.Options{Home: home, Delay: 2 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Close)
	return m
}

type frame struct {
	ID     string          `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
	Params struct {
		Type      string         `json:"type"`
		SessionID string         `json:"session_id"`
		Payload   map[string]any `json:"payload"`
	} `json:"params"`
}

type rpc struct {
	t  *testing.T
	ws *websocket.Conn
	n  int
}

func (c *rpc) read(ctx context.Context) frame {
	c.t.Helper()
	_, b, err := c.ws.Read(ctx)
	if err != nil {
		c.t.Fatalf("read: %v", err)
	}
	var f frame
	if err := json.Unmarshal(b, &f); err != nil {
		c.t.Fatalf("frame %s: %v", b, err)
	}
	return f
}

// call sends a request and returns its result, skipping events that arrive first.
func (c *rpc) call(ctx context.Context, method string, params map[string]any) json.RawMessage {
	c.t.Helper()
	c.n++
	id := fmt.Sprint("e", c.n)
	b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params})
	if err := c.ws.Write(ctx, websocket.MessageText, b); err != nil {
		c.t.Fatal(err)
	}
	for {
		f := c.read(ctx)
		if f.ID == id {
			if f.Error != nil {
				c.t.Fatalf("%s: %s", method, f.Error)
			}
			return f.Result
		}
	}
}

func TestChatOverSocket(t *testing.T) {
	url, _, _ := start(t, true)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(url, "http")+"/api/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	c := &rpc{t: t, ws: ws}

	if f := c.read(ctx); f.Params.Type != "gateway.ready" {
		t.Fatalf("first frame = %q, want gateway.ready", f.Params.Type)
	}
	var created struct {
		SessionID string `json:"session_id"`
	}
	json.Unmarshal(c.call(ctx, "session.create", map[string]any{"request_id": "r1", "source": "gui"}), &created)
	if created.SessionID == "" {
		t.Fatal("session.create returned no session_id")
	}
	c.call(ctx, "prompt.submit", map[string]any{"session_id": created.SessionID, "submission_id": "s1", "text": "hello"})

	var streamed strings.Builder
	var tools []string
	for {
		f := c.read(ctx)
		if f.Method != "event" || f.Params.SessionID != created.SessionID {
			continue
		}
		p := f.Params.Payload
		switch f.Params.Type {
		case "message.delta":
			if s, ok := p["text"].(string); ok {
				streamed.WriteString(s)
			}
		case "tool.complete":
			tools = append(tools, p["name"].(string))
		case "message.complete":
			want := mockhermes.Reply("hello")
			if streamed.String() != want || p["text"] != want {
				t.Fatalf("streamed %q, final %q; want %q", streamed.String(), p["text"], want)
			}
			if len(tools) != 1 {
				t.Fatalf("tool calls = %v, want one", tools)
			}
			return
		}
	}
}

func TestHTTPPassthrough(t *testing.T) {
	url, _, _ := start(t, true)
	// Two requests: each must carry its own fresh one-use ticket.
	for range 2 {
		resp, err := http.Get(url + "/api/profiles")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != 200 || !strings.Contains(string(body), `"default"`) {
			t.Fatalf("GET /api/profiles = %d %s", resp.StatusCode, body)
		}
	}
}

func TestHermesUnavailable(t *testing.T) {
	url, _, _ := start(t, false)
	resp, err := http.Get(url + "/api/profiles")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadGateway {
		t.Fatalf("GET /api/profiles with no gateway = %d, want 502", resp.StatusCode)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(url, "http")+"/api/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = ws.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusTryAgainLater {
		t.Fatalf("socket with no gateway closed with %v, want StatusTryAgainLater", err)
	}
}

func TestBrowserChat(t *testing.T) {
	url, _, mock := start(t, true)
	ctx := browserChat(t, url, nil)
	base := strings.TrimSuffix(os.Getenv("HERMES_UI_BASE"), "/")
	const prompt = "hello from the browser"

	// The new session gets a URL and a sidebar entry under Hermes' title; sessions from other sources are shown too.
	const inbox = `nav section[aria-label="Inbox"] button`
	if err := chromedp.Do(ctx,
		chromedp.WaitVisible(inbox+`[aria-expanded="false"]`),
		chromedp.Click(inbox),
		chromedp.Poll[chromedp.Void](`document.querySelector('nav [data-session-id]')?.textContent === `+jsString(mockhermes.Title(prompt))),
		chromedp.WaitVisible(`[aria-label="Context window used: 20%"]`),
	); err != nil {
		t.Fatal(err)
	}
	path, err := chromedp.Run(ctx, chromedp.Evaluate[string](`location.pathname`))
	if err != nil {
		t.Fatal(err)
	}
	sidebar, err := chromedp.Run(ctx, chromedp.TextContent(`nav`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(path, base+"/s/local-") {
		t.Fatalf("path after first message = %q, want %s/s/<session>", path, base)
	}
	if !strings.Contains(sidebar, "From CLI") {
		t.Fatalf("sidebar omits non-GUI session: %q", sidebar)
	}

	// Reloading the session's URL restores its transcript from Hermes.
	if err := chromedp.Do(ctx,
		chromedp.Reload(),
		chromedp.WaitVisible(inbox+`[aria-expanded="false"]`),
		chromedp.Poll[chromedp.Void](`[...document.querySelectorAll('[data-role="assistant"]')].some(e => e.textContent.includes(`+jsString(mockhermes.Reply(prompt))+`) && e.textContent.includes("2 steps"))`),
		chromedp.WaitVisible(`[data-role="user"]`),
		chromedp.WaitVisible(`[aria-label="Context window used: 20%"]`),
		// Expanding the trace renders markdown reasoning and a compact tool row (no raw JSON in summary).
		chromedp.Click(`[data-role="assistant"] details > summary`),
		chromedp.Poll[chromedp.Void](`document.querySelector('[data-role="assistant"] details [data-streamdown="strong"]')?.textContent === "Considering the request"`),
		chromedp.Poll[chromedp.Void](`(() => { const s = document.querySelector('[data-role="assistant"] details details > summary')?.textContent ?? ""; return s.includes("terminal") && s.includes("echo mock") && !s.includes("{") })()`),
	); err != nil {
		t.Fatal(err)
	}

	// A chat started in a new category is filed under that category (name-only, no folder needed).
	const categoryPrompt = "a category question"
	if err := chromedp.Do(ctx,
		chromedp.Click(`//button[contains(., "New category")]`),
		chromedp.SendKeys(`//label[contains(., "Name")]//input`, "Travel\n"),
		chromedp.Poll[chromedp.Void](`location.pathname.startsWith(`+jsString(base+"/c/")+`)`),
		chromedp.WaitNotPresent(`[role="dialog"]`),
		chromedp.Click(`//section[@aria-label="Travel"]//button[@aria-expanded="false" and .="Travel"]`),
		chromedp.SendKeys(`textarea[aria-label="Message"]`, categoryPrompt+"\n"),
		chromedp.Poll[chromedp.Void](`document.querySelector('section[aria-label="Travel"] [data-session-id]')?.textContent === `+jsString(mockhermes.Title(categoryPrompt))),
	); err != nil {
		t.Fatal(err)
	}

	// Hermes' approvals and clarifying questions are answered inline, and Stop interrupts a turn.
	lastReply := func(want string) chromedp.Action[chromedp.Void] {
		return chromedp.Poll[chromedp.Void](`[...document.querySelectorAll('[data-role="assistant"]')].at(-1)?.textContent.includes(` + jsString(want) + `)`)
	}
	// Clicks the element at xpath once it exists. The cards slide in while the chat scrolls, so a
	// pointer click at a computed position can land beside them.
	press := func(xpath string) chromedp.Action[chromedp.Void] {
		return chromedp.Poll[chromedp.Void](`(() => { const el = document.evaluate(` + jsString(xpath) + `, document, null, 9, null).singleNodeValue; el?.click(); return Boolean(el) })()`)
	}
	composer := `textarea[aria-label="Message"]`
	if err := chromedp.Do(ctx,
		lastReply(mockhermes.Reply(categoryPrompt)),
		chromedp.SendKeys(composer, "please "+mockhermes.WordApprove+" this\n"),
		chromedp.WaitVisible(`[data-role="assistant"] > details[open] [aria-label="Running"]`),
		press(`//*[@aria-label="Approval needed"]//button[.="Deny"]`),
		lastReply("Approval: deny"),
		chromedp.Poll[chromedp.Void](`[...document.querySelectorAll('[data-role="assistant"] > details')].at(-1)?.open === false`),
		chromedp.SendKeys(composer, "now "+mockhermes.WordClarify+"\n"),
		press(`//*[@aria-label="Hermes has a question"]//button[.="blue"]`),
		press(`//*[@aria-label="Hermes has a question"]//button[.="Answer"]`),
		lastReply("You picked: blue"),
		chromedp.SendKeys(composer, "be "+mockhermes.WordSlow+"\n"),
		chromedp.WaitVisible(`[aria-label="Context window used: 70%"]`),
		press(`//button[.="Stop"]`),
		lastReply("Stopped"),
		chromedp.WaitVisible(`//button[.="Send"]`),
	); err != nil {
		t.Fatal(err)
	}

	// The palette switches the chat's model, and Hermes keeps it.
	palette := `input[aria-label="Command"]`
	if err := chromedp.Do(ctx,
		press(`//button[@aria-label="Open command palette"]`),
		chromedp.SendKeys(palette, "switch model\n"),
		chromedp.WaitVisible(`//*[@cmdk-item][contains(., "other/fast")]`),
		chromedp.SendKeys(palette, "fast\n"),
		chromedp.WaitVisible(`//header//button[.="other/fast"]`),
		chromedp.Reload(),
		chromedp.WaitVisible(`//header//button[.="other/fast"]`),
	); err != nil {
		t.Fatal(err)
	}

	// An image and a file go up through Hermes' attach calls and come back from its transcript.
	dir := t.TempDir()
	png, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
	if err := os.WriteFile(dir+"/dot.png", png, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dir+"/notes.txt", []byte("notes"), 0o644); err != nil {
		t.Fatal(err)
	}
	lastUser := `[...document.querySelectorAll('[data-role="user"]')].at(-1)`
	attached := chromedp.Poll[chromedp.Void](lastUser + `?.querySelector('img')?.src.startsWith('data:image/png') && ` + lastUser + `.textContent.includes('notes.txt') && !` + lastUser + `.textContent.includes('[screenshot]')`)
	if err := chromedp.Do(ctx,
		chromedp.SetUploadFiles(`input[type="file"]`, []string{dir + "/dot.png", dir + "/notes.txt"}),
		chromedp.SendKeys(composer, "see attached\n"),
		lastReply("see attached"),
		chromedp.Reload(),
		attached,
	); err != nil {
		t.Fatal(err)
	}

	// A dropped connection mid-reply: the page reconnects and replays what it missed, so the reply
	// keeps its trace and ends complete.
	const slow = "a " + mockhermes.WordSlow + " one"
	if err := chromedp.Do(ctx,
		chromedp.SendKeys(composer, slow+"\n"),
		lastReply("and on and on"),
		chromedp.Func(func(context.Context, *chromedp.Target) error { mock.DropConnections(); return nil }),
		lastReply(mockhermes.Reply(slow)),
		chromedp.Poll[chromedp.Void](`[...document.querySelectorAll('[data-role="assistant"]')].at(-1).textContent.includes("2 steps")`),
	); err != nil {
		t.Fatal(err)
	}
	final, err := chromedp.Run(ctx, chromedp.Evaluate[string](`[...document.querySelectorAll('[data-role="reply"]')].at(-1)?.textContent ?? ""`))
	if err != nil {
		t.Fatal(err)
	}
	if want := mockhermes.SlowPrefix + mockhermes.Reply(slow); strings.TrimSpace(final) != strings.TrimSpace(want) {
		t.Fatalf("reply after reconnect = %q, want %q", final, want)
	}
}

// The page loads while Hermes is down; a message sent then is delivered once Hermes is up.
func TestBrowserSendsBeforeHermesIsUp(t *testing.T) {
	url, home, _ := start(t, false)
	browserChat(t, url, func() { startMock(t, home) })
}

// browserChat sends one message from the built UI and checks the streamed reply. afterSend,
// if set, runs once the message is typed. It returns the browser context for further checks.
func browserChat(t *testing.T, url string, afterSend func()) context.Context {
	t.Helper()
	index, err := fs.ReadFile(web.Dist(), "index.html")
	if err != nil || !strings.Contains(string(index), "<script") {
		t.Fatal("web/dist has no built UI; run `make build` first")
	}
	ctx, cancel := chromedp.NewContext(context.Background())
	t.Cleanup(cancel)
	ctx, cancel = context.WithTimeout(ctx, 30*time.Second)
	t.Cleanup(cancel)

	const prompt = "hello from the browser"
	composer := `textarea[aria-label="Message"]`
	if err := chromedp.Do(ctx,
		// Wide enough for the desktop layout, where the sidebar is always shown.
		chromedp.EmulateViewport(1280, 800),
		chromedp.Navigate(url+"/"),
		chromedp.WaitEnabled(composer),
		chromedp.SendKeys(composer, prompt+"\n"),
	); err != nil {
		t.Fatal(err)
	}
	if afterSend != nil {
		afterSend()
	}
	if err := chromedp.Do(ctx,
		chromedp.WaitVisible(`[data-role="user"]`),
		chromedp.Poll[chromedp.Void](`[...document.querySelectorAll('[data-role="assistant"]')].some(e => e.textContent.includes(`+jsString(mockhermes.Reply(prompt))+`))`),
	); err != nil {
		t.Fatal(err)
	}
	user, err := chromedp.Run(ctx, chromedp.Text(`[data-role="user"]`))
	if err != nil {
		t.Fatal(err)
	}
	reply, err := chromedp.Run(ctx, chromedp.Text(`[data-role="assistant"]`))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(user, prompt) {
		t.Fatalf("user bubble = %q, want %q", user, prompt)
	}
	// The mock's turn has reasoning plus one tool call.
	if !strings.Contains(reply, "2 steps") {
		t.Fatalf("assistant message %q has no collapsed two-step trace", reply)
	}
	return ctx
}

func jsString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
