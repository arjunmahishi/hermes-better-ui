// Package mockhermes is a fake Hermes gateway for tests and local development. It speaks the
// same wire protocol as a real gateway: the control socket ($HOME/gateway.sock: identify,
// session-ticket), ticketed REST, and the canonical JSON-RPC socket at /api/ws. Frame shapes
// follow captures from a real gateway. It is not a model: replies are scripted.
package mockhermes

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Options configures a Mock.
type Options struct {
	Home  string        // directory for gateway.sock; must exist
	Delay time.Duration // pause between streamed frames
	Seed  bool          // preload a demo session with markdown reasoning and varied tool calls
}

// Mock is a running fake gateway.
type Mock struct {
	opts       Options
	instanceID string
	control    net.Listener
	http       *http.Server
	origin     string

	mu       sync.Mutex
	tickets  map[string]ticket
	sessions map[string]*session
	projects []*project
	conns    map[*conn]bool
	files    map[string]string // path on the "Hermes machine" → data URL
}

type project struct {
	ID, Slug, Name, Path string
	Archived             bool
	Created              int64
}

type ticket struct {
	purpose string
	expires time.Time
}

type session struct {
	id          string
	title       string
	cwd         string
	source      string
	archived    bool
	started     float64
	lastActive  float64
	messages    []map[string]any
	contextUsed int
	seq         int
	generation  int
	revision    int
	running     bool
	replayEpoch string
	stop        chan struct{}    // closed by session.interrupt during a turn
	events      []map[string]any // replay ring: every event's params, oldest first
	model       string
	provider    string
	reasoning   string
	subs        map[*conn]bool
}

// Start runs a mock gateway: control socket in opts.Home, HTTP on a free loopback port.
func Start(opts Options) (*Mock, error) {
	sock := filepath.Join(opts.Home, "gateway.sock")
	os.Remove(sock)
	control, err := net.Listen("unix", sock)
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		control.Close()
		return nil, err
	}
	m := &Mock{
		opts:       opts,
		instanceID: randomID(),
		control:    control,
		origin:     "http://" + ln.Addr().String(),
		tickets:    map[string]ticket{},
		sessions:   map[string]*session{},
		conns:      map[*conn]bool{},
		files:      map[string]string{},
	}
	// A messaging session, which the UI must leave out of its lists.
	now := float64(time.Now().Unix())
	m.sessions["discord-1"] = &session{id: "discord-1", title: "From Discord", source: "discord",
		started: now - 60, lastActive: now - 60, replayEpoch: randomID(), subs: map[*conn]bool{},
		messages: []map[string]any{{"role": "user", "content": "hi from discord"}}}
	if opts.Seed {
		m.seedDemo(now)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ws", m.serveSocket)
	mux.HandleFunc("GET /api/profiles", m.withTicket(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"profiles": []map[string]any{
			{"name": "default", "path": opts.Home, "is_default": true, "model": "mock/model"},
		}})
	}))
	mux.HandleFunc("GET /api/fs/read-data-url", m.withTicket(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		data, ok := m.files[r.URL.Query().Get("path")]
		m.mu.Unlock()
		if !ok {
			http.Error(w, `{"detail":"Not found"}`, http.StatusNotFound)
			return
		}
		writeJSON(w, map[string]any{"dataUrl": data})
	}))
	m.http = &http.Server{Handler: mux}
	go m.http.Serve(ln)
	go m.serveControl()
	return m, nil
}

// Origin is the mock's API origin, as identify reports it.
func (m *Mock) Origin() string { return m.origin }

// Close stops the mock.
func (m *Mock) Close() {
	m.control.Close()
	m.http.Close()
}

// ---- control socket ----

func (m *Mock) serveControl() {
	for {
		c, err := m.control.Accept()
		if err != nil {
			return
		}
		go m.handleControl(c)
	}
}

func (m *Mock) handleControl(c net.Conn) {
	defer c.Close()
	line, err := bufio.NewReader(c).ReadBytes('\n')
	if err != nil {
		return
	}
	var req struct {
		Verb   string `json:"verb"`
		Params struct {
			ProfileID  string `json:"profile_id"`
			InstanceID string `json:"instance_id"`
			Purpose    string `json:"purpose"`
		} `json:"params"`
	}
	reply := func(ok bool, v any) {
		resp := map[string]any{"ok": ok, "protocol": 1, "id": 1}
		if ok {
			resp["result"] = v
		} else {
			resp["error"] = v
		}
		b, _ := json.Marshal(resp)
		c.Write(append(b, '\n'))
	}
	if json.Unmarshal(line, &req) != nil {
		reply(false, "bad request")
		return
	}
	switch req.Verb {
	case "identify":
		reply(true, map[string]any{
			"protocol": 1, "kind": "hermes-gateway", "state": "ready",
			"hermes_home": m.opts.Home, "instance_id": m.instanceID, "runtime_protocol": 1,
			"authority_epoch": 1, "api_origin": m.origin,
			"served_profiles": []map[string]any{{"profile_id": m.opts.Home, "home": m.opts.Home}},
			"capabilities":    []string{"session-authority-v1", "durable-admission-v1", "event-replay-v1"},
		})
	case "session-ticket":
		p := req.Params
		if p.InstanceID != m.instanceID || p.ProfileID != m.opts.Home {
			reply(false, "stale instance or unknown profile")
			return
		}
		t := randomID()
		m.mu.Lock()
		m.tickets[t] = ticket{purpose: p.Purpose, expires: time.Now().Add(30 * time.Second)}
		m.mu.Unlock()
		reply(true, map[string]any{"ticket": t, "expires_in_seconds": 30, "instance_id": m.instanceID, "profile_id": m.opts.Home})
	default:
		reply(false, "unknown verb")
	}
}

// redeem consumes a one-use ticket; it reports whether it was valid for purpose.
func (m *Mock) redeem(t, purpose string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	tk, ok := m.tickets[t]
	delete(m.tickets, t)
	return ok && tk.purpose == purpose && time.Now().Before(tk.expires)
}

func (m *Mock) withTicket(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !m.redeem(r.Header.Get("X-Hermes-Gateway-Ticket"), "native-http") {
			http.Error(w, `{"detail":"Unauthorized"}`, http.StatusUnauthorized)
			return
		}
		h(w, r)
	}
}

// ---- gateway socket ----

type conn struct {
	ws *websocket.Conn
	mu sync.Mutex // serializes writes

	// Set by client.capabilities: only such clients are sent server→client requests.
	answers bool
	pending map[string]chan map[string]any // server request id → its response
}

func (c *conn) send(v any) {
	b, _ := json.Marshal(v)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ws.Write(context.Background(), websocket.MessageText, b)
}

func (m *Mock) serveSocket(w http.ResponseWriter, r *http.Request) {
	var gateway, valid bool
	for _, p := range strings.Split(r.Header.Get("Sec-WebSocket-Protocol"), ",") {
		p = strings.TrimSpace(p)
		gateway = gateway || p == "hermes-gateway-v1"
		if t, ok := strings.CutPrefix(p, "hermes-gateway-ticket."); ok {
			valid = m.redeem(t, "interactive")
		}
	}
	if !gateway || !valid {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{"hermes-gateway-v1"}})
	if err != nil {
		return
	}
	ws.SetReadLimit(64 << 20)
	c := &conn{ws: ws, pending: map[string]chan map[string]any{}}
	m.mu.Lock()
	m.conns[c] = true
	m.mu.Unlock()
	defer m.unsubscribe(c)
	c.send(event("gateway.ready", "", map[string]any{
		"skin": map[string]any{"name": "default"}, "replay_epoch": m.instanceID,
	}, nil))
	for {
		_, b, err := ws.Read(r.Context())
		if err != nil {
			return
		}
		var req struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params map[string]any  `json:"params"`
			Result map[string]any  `json:"result"`
			Error  any             `json:"error"`
		}
		if json.Unmarshal(b, &req) != nil {
			continue
		}
		if req.Method == "" {
			// A response to one of our server→client requests; an error answers nil.
			var id string
			json.Unmarshal(req.ID, &id)
			m.mu.Lock()
			ch := c.pending[id]
			delete(c.pending, id)
			m.mu.Unlock()
			if ch != nil {
				if req.Error != nil {
					req.Result = nil
				}
				ch <- req.Result
			}
			continue
		}
		result, rpcErr := m.dispatch(c, req.Method, req.Params)
		resp := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		if rpcErr != nil {
			resp["error"] = rpcErr
		} else {
			resp["result"] = result
		}
		c.send(resp)
	}
}

func (m *Mock) unsubscribe(c *conn) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.conns, c)
	for _, s := range m.sessions {
		delete(s.subs, c)
	}
}

// broadcast sends an unscoped event (sessions.changed, projects.changed) to every socket.
func (m *Mock) broadcast(typ string, payload map[string]any) {
	m.mu.Lock()
	conns := make([]*conn, 0, len(m.conns))
	for c := range m.conns {
		conns = append(conns, c)
	}
	m.mu.Unlock()
	for _, c := range conns {
		c.send(event(typ, "", payload, nil))
	}
}

type rpcError struct {
	Code    int            `json:"code"`
	Message string         `json:"message"`
	Data    map[string]any `json:"data,omitempty"`
}

func invalidParams(fields ...string) *rpcError {
	return &rpcError{Code: 4001, Message: "invalid_params", Data: map[string]any{"reason": "invalid_params", "fields": fields}}
}

func (m *Mock) dispatch(c *conn, method string, p map[string]any) (any, *rpcError) {
	switch method {
	case "ping":
		return map[string]any{"pong": true}, nil
	case "client.capabilities":
		m.mu.Lock()
		c.answers = p["server_requests"] == true
		m.mu.Unlock()
		return map[string]any{"server_requests": []string{"approval", "clarify"}, "canonical_clarify_batch": true}, nil
	case "session.interrupt":
		return m.interrupt(p)
	case "session.events.since":
		return m.eventsSince(p)
	case "image.attach_bytes":
		return m.attachImage(p)
	case "file.attach":
		return m.attachFile(p)
	case "model.options":
		if err := allowed(p, "profile", "session_id", "explicit_only", "include_unconfigured", "refresh"); err != nil {
			return nil, err
		}
		return map[string]any{"model": "mock/model", "provider": "mock", "providers": []map[string]any{
			{"slug": "mock", "name": "Mock", "authenticated": true, "is_current": true, "models": []string{"mock/model", "mock/big-model"}},
			{"slug": "other", "name": "Other", "authenticated": true, "models": []string{"other/fast"}},
			{"slug": "locked", "name": "Locked", "authenticated": false, "models": []string{"locked/model"}},
		}}, nil
	case "session.create":
		return m.create(c, p)
	case "session.resume":
		return m.resume(c, p)
	case "prompt.submit":
		return m.submit(p)
	case "session.mutate":
		return m.mutate(p)
	case "projects.tree":
		return m.tree(p)
	case "projects.project_sessions":
		return m.projectSessions(p)
	case "projects.list":
		return m.listProjects(p)
	case "projects.create":
		return m.createProject(p)
	case "projects.update":
		return m.updateProject(p)
	case "projects.archive":
		return m.archiveProject(p)
	}
	return nil, &rpcError{Code: -32601, Message: "unknown method: " + method, Data: map[string]any{"reason": "unknown_method"}}
}

// allowed mirrors the canonical contract's closed key sets: unknown keys are refused.
func allowed(p map[string]any, keys ...string) *rpcError {
	var bad []string
	for k := range p {
		ok := false
		for _, a := range keys {
			ok = ok || k == a
		}
		if !ok {
			bad = append(bad, k)
		}
	}
	if bad != nil {
		return invalidParams(bad...)
	}
	return nil
}

func str(p map[string]any, k string) string { s, _ := p[k].(string); return s }

func (m *Mock) create(c *conn, p map[string]any) (any, *rpcError) {
	if err := allowed(p, "request_id", "source", "cwd", "model", "provider", "reasoning", "profile", "title", "hidden", "cwd_explicit"); err != nil {
		return nil, err
	}
	if str(p, "source") != "gui" && str(p, "source") != "" {
		return nil, invalidParams("source")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	now := float64(time.Now().UnixNano()) / 1e9
	s := &session{
		id: "local-" + randomID(), title: str(p, "title"), cwd: str(p, "cwd"), source: "local",
		started: now, lastActive: now, replayEpoch: randomID(), subs: map[*conn]bool{c: true},
		model: str(p, "model"), provider: str(p, "provider"), reasoning: str(p, "reasoning"),
	}
	if s.model == "" {
		s.model, s.provider = "mock/model", "mock"
	}
	m.sessions[s.id] = s
	return s.snapshot(), nil
}

func (m *Mock) resume(c *conn, p map[string]any) (any, *rpcError) {
	if err := allowed(p, "session_id", "profile", "omit_messages"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[str(p, "session_id")]
	if !ok {
		return nil, &rpcError{Code: 4004, Message: "not_found", Data: map[string]any{"reason": "not_found"}}
	}
	s.subs[c] = true
	return s.snapshot(), nil
}

func (s *session) snapshot() map[string]any {
	return map[string]any{
		"session_id": s.id, "stored_session_id": s.id, "messages": s.messages,
		"message_count": len(s.messages), "running": s.running, "replay_epoch": s.replayEpoch,
		"last_sequence": s.seq, "execution_generation": s.generation, "revision": s.revision,
		"pending": []any{}, "prompts": []any{}, "open_requests": []any{},
		"info": map[string]any{"title": s.title, "cwd": s.cwd, "model": s.model, "provider": s.provider, "reasoning_effort": s.reasoning, "source": s.source, "usage": contextUsage(s.contextUsed)},
	}
}

func (m *Mock) submit(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "session_id", "submission_id", "text", "attachments", "profile", "queued"); err != nil {
		return nil, err
	}
	text := str(p, "text")
	if str(p, "submission_id") == "" || text == "" {
		return nil, invalidParams("submission_id", "text")
	}
	m.mu.Lock()
	s, ok := m.sessions[str(p, "session_id")]
	if !ok {
		m.mu.Unlock()
		return nil, &rpcError{Code: 4004, Message: "not_found", Data: map[string]any{"reason": "not_found"}}
	}
	if s.running {
		m.mu.Unlock()
		return nil, &rpcError{Code: 4009, Message: "session_busy", Data: map[string]any{"reason": "session_busy"}}
	}
	s.running = true
	s.generation++
	s.stop = make(chan struct{})
	admission := randomID()
	// As Hermes stores it: the text, a blank line, a marker per image, then a placeholder per image.
	content, placeholders := text, ""
	for i, a := range anySlice(p["attachments"]) {
		att, _ := a.(map[string]any)
		if str(att, "path") == "" || str(att, "mime") == "" {
			m.mu.Unlock()
			return nil, invalidParams("attachments")
		}
		if i == 0 {
			content += "\n"
		}
		content += "\n[Image attached at: " + str(att, "path") + "]"
		placeholders += "\n[screenshot]"
	}
	content += placeholders
	s.messages = append(s.messages, map[string]any{"role": "user", "content": content})
	s.lastActive = float64(time.Now().UnixNano()) / 1e9
	// Auto-titling, as Hermes does after the first prompt.
	retitle := s.title == ""
	if retitle {
		s.title = Title(text)
	}
	m.mu.Unlock()
	if retitle {
		m.emit(s, admission, "session.title", map[string]any{"session_id": s.id, "title": s.title})
		m.broadcast("sessions.changed", map[string]any{})
	}
	go m.runTurn(s, admission, text)
	return map[string]any{"admission_id": admission, "status": "queued", "outcome": nil}, nil
}

// Title is the mock's auto-title for a session whose first prompt is prompt.
func Title(prompt string) string {
	words := strings.Fields(prompt)
	if len(words) > 4 {
		words = words[:4]
	}
	return "About " + strings.Join(words, " ")
}

// Reply is the mock's scripted answer to a prompt.
func Reply(prompt string) string { return "You said: " + prompt }

// Prompts containing these words script the turn: an approval, a clarifying question, or a slow
// reply (to be stopped).
const (
	WordApprove = "approve"
	WordClarify = "clarify"
	WordSlow    = "slow"
)

// SlowPrefix starts a slow reply, streamed over about two seconds.
var SlowPrefix = strings.Repeat("and on ", 20)

func contextUsage(used int) map[string]any {
	return map[string]any{"context_used": used, "context_max": 1000}
}

// runTurn streams one scripted turn with the frame sequence a real gateway sends.
func (m *Mock) runTurn(s *session, admission, prompt string) {
	reply := Reply(prompt)
	reasoning := "**Considering the request**\nChecking the workspace with `terminal` before replying."
	toolID := "call_" + randomID()
	result, isErr := `{"output": "mock\n", "exit_code": 0}`, false
	m.emit(s, admission, "session.info", map[string]any{"running": true, "execution_generation": s.generation})
	m.emit(s, admission, "message.start", map[string]any{})
	m.emit(s, admission, "session.usage", map[string]any{"usage": contextUsage(s.contextUsed + 100)})
	if m.opts.Delay > 10*time.Millisecond {
		// Pause briefly in dev mode so the loading indicator is visible before text streams.
		time.Sleep(15 * m.opts.Delay)
	}
	for _, w := range strings.SplitAfter(reasoning, " ") {
		m.emit(s, admission, "reasoning.delta", map[string]any{"text": w})
	}
	args := map[string]any{"command": "echo mock"}
	m.emit(s, admission, "tool.start", map[string]any{"tool_id": toolID, "tool_call_id": toolID, "name": "terminal", "tool_name": "terminal", "context": "echo mock", "args": args})
	switch {
	case strings.Contains(prompt, WordApprove):
		res := m.ask(s, "approval", map[string]any{"session_id": s.id, "request_id": randomID(), "command": "rm -rf build",
			"description": "delete the build folder", "choices": []string{"once", "session", "always", "deny"}})
		choice, _ := res["choice"].(string)
		if choice == "" || choice == "deny" {
			choice, result, isErr = "deny", "BLOCKED: denied by the user", true
		}
		reply = "Approval: " + choice
	case strings.Contains(prompt, WordClarify):
		res := m.ask(s, "clarify", map[string]any{"session_id": s.id, "questions": []map[string]any{
			{"qid": "color", "question": "Which color?", "choices": []string{"red", "blue"}, "multi_select": false}}})
		answers, _ := res["answers"].(map[string]any)
		picked, _ := answers["color"].(string)
		reply = "You picked: " + picked
		if picked == "" {
			reply = "No answer"
		}
	}
	m.emit(s, admission, "tool.complete", map[string]any{"tool_id": toolID, "tool_call_id": toolID, "name": "terminal", "tool_name": "terminal", "args": args, "is_error": isErr, "result": result})
	m.emit(s, admission, "message.delta", map[string]any{"text": nil}) // segment boundary
	pause := time.Duration(0)
	if strings.Contains(prompt, WordSlow) {
		reply, pause = SlowPrefix+reply, 50*time.Millisecond
	}
	streamed, status := "", "complete"
	for _, w := range strings.SplitAfter(reply, " ") {
		if m.stopped(s) {
			status = "interrupted"
			break
		}
		time.Sleep(pause)
		streamed += w
		m.emit(s, admission, "message.delta", map[string]any{"text": w})
	}
	m.mu.Lock()
	s.running = false
	s.contextUsed += 200
	usage := contextUsage(s.contextUsed)
	// Stored transcript rows, in the shape a real session.resume returns.
	s.messages = append(s.messages,
		map[string]any{"role": "assistant", "content": "", "reasoning": reasoning, "tool_calls": []map[string]any{
			{"id": toolID, "type": "function", "function": map[string]any{"name": "terminal", "arguments": `{"command":"echo mock"}`}},
		}},
		map[string]any{"role": "tool", "content": result, "tool_call_id": toolID, "tool_name": "terminal"},
		map[string]any{"role": "assistant", "content": streamed},
	)
	m.mu.Unlock()
	m.emit(s, admission, "message.complete", map[string]any{
		"text": streamed, "content": streamed, "admission_id": admission, "outcome": "completed",
		"status": status, "reasoning": reasoning, "usage": usage,
	})
	m.emit(s, admission, "session.info", map[string]any{"running": false, "execution_generation": s.generation})
}

func (m *Mock) stopped(s *session) bool {
	select {
	case <-s.stop:
		return true
	default:
		return false
	}
}

// ask sends a server→client request to the session's answering clients and waits for the first
// response (nil when nobody can answer, on an error answer, or when the turn is interrupted).
func (m *Mock) ask(s *session, method string, params map[string]any) map[string]any {
	id := "sr-" + randomID()
	ch := make(chan map[string]any, 1)
	m.mu.Lock()
	var targets []*conn
	for c := range s.subs {
		if c.answers {
			c.pending[id] = ch
			targets = append(targets, c)
		}
	}
	m.mu.Unlock()
	if len(targets) == 0 {
		return nil
	}
	for _, c := range targets {
		c.send(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params})
	}
	select {
	case res := <-ch:
		return res
	case <-s.stop:
		for _, c := range targets {
			c.send(event("request.cancel", "", map[string]any{"id": id, "method": method, "reason": "interrupted"}, nil))
		}
		return nil
	}
}

func (m *Mock) interrupt(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "session_id", "execution_generation"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[str(p, "session_id")]
	if !ok {
		return nil, &rpcError{Code: 4004, Message: "not_found", Data: map[string]any{"reason": "not_found"}}
	}
	if gen, _ := p["execution_generation"].(float64); int(gen) != s.generation {
		return nil, refusal("stale_generation")
	}
	if s.running && !m.stoppedLocked(s) {
		close(s.stop)
	}
	return map[string]any{"ref": map[string]any{"profile_id": m.opts.Home, "session_id": s.id}, "instance_id": m.instanceID,
		"authority_epoch": 1, "revision": s.revision, "execution_generation": s.generation, "execution_state": "idle"}, nil
}

func (m *Mock) stoppedLocked(s *session) bool { return s.stop == nil || m.stopped(s) }

// seedDemo preloads a GUI session with markdown reasoning and varied tool calls for local dev.
func (m *Mock) seedDemo(now float64) {
	m.sessions["seed-trace-demo"] = &session{
		id:          "seed-trace-demo",
		title:       "Trace & reasoning demo",
		source:      "gui",
		started:     now - 300,
		lastActive:  now - 120,
		contextUsed: 340,
		model:       "mock/model",
		provider:    "mock",
		reasoning:   "medium",
		replayEpoch: randomID(),
		subs:        map[*conn]bool{},
		messages: []map[string]any{
			{"role": "user", "content": "Inspect the gateway reconnect logic and patch the retry delay."},
			{
				"role":      "assistant",
				"content":   "",
				"reasoning": "**Investigating reconnect backoff**\nI'll inspect `web/src/lib/gateway.ts`, search for retry timers, and verify the tests pass after patching:\n\n- Check `read_file` on the socket client\n- Confirm no other files duplicate the backoff constant\n- Run `pnpm build` to verify types",
				"tool_calls": []map[string]any{
					{"id": "seed-1", "type": "function", "function": map[string]any{"name": "read_file", "arguments": `{"path":"web/src/lib/gateway.ts","offset":1,"limit":120}`}},
					{"id": "seed-2", "type": "function", "function": map[string]any{"name": "search_files", "arguments": `{"pattern":"reconnectDelay","path":"web/src","limit":50}`}},
					{"id": "seed-3", "type": "function", "function": map[string]any{"name": "web_search", "arguments": `{"query":"websocket exponential backoff jitter","limit":3}`}},
					{"id": "seed-4", "type": "function", "function": map[string]any{"name": "patch", "arguments": `{"path":"web/src/lib/gateway.ts","old_string":"const DELAY = 500\n// old block","new_string":"const DELAY = 1000\n// new block"}`}},
					{"id": "seed-5", "type": "function", "function": map[string]any{"name": "terminal", "arguments": `{"command":"cd web && pnpm build","timeout":60}`}},
				},
			},
			{"role": "tool", "tool_call_id": "seed-1", "tool_name": "read_file", "content": "export class GatewayClient {\n  private delay = 500\n}"},
			{"role": "tool", "tool_call_id": "seed-2", "tool_name": "search_files", "content": "web/src/lib/gateway.ts:42: private reconnectDelay = 500"},
			{"role": "tool", "tool_call_id": "seed-3", "tool_name": "web_search", "content": "1. Exponential Backoff and Jitter — AWS Architecture Blog"},
			{"role": "tool", "tool_call_id": "seed-4", "tool_name": "patch", "content": "Patched web/src/lib/gateway.ts (+1/-1)"},
			{"role": "tool", "tool_call_id": "seed-5", "tool_name": "terminal", "content": "✓ built in 1.12s"},
			{"role": "assistant", "content": "Updated the reconnect delay in `web/src/lib/gateway.ts` and verified `pnpm build` passes."},
		},
	}
}

// Hermes keeps a bounded ring of each session's events for replay.
const replayRing = 512

func (m *Mock) eventsSince(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "session_id", "last_sequence", "last_seen", "replay_epoch"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.sessions[str(p, "session_id")]
	if !ok {
		return nil, &rpcError{Code: 4004, Message: "not_found", Data: map[string]any{"reason": "not_found"}}
	}
	last, _ := p["last_seen"].(float64)
	if v, ok := p["last_sequence"].(float64); ok {
		last = v
	}
	out := []map[string]any{}
	truncated := len(s.events) > 0 && s.events[0]["seq"].(int) > int(last)+1
	for _, e := range s.events {
		if e["seq"].(int) > int(last) {
			out = append(out, e)
		}
	}
	epochOK := str(p, "replay_epoch") == "" || str(p, "replay_epoch") == s.replayEpoch
	return map[string]any{"events": out, "latest_seq": s.seq, "last_sequence": s.seq, "epoch": s.replayEpoch,
		"replay_epoch": s.replayEpoch, "truncated": truncated, "snapshot_required": !epochOK || truncated, "count": len(out)}, nil
}

// DropConnections closes every client socket, as a network blip would.
func (m *Mock) DropConnections() {
	m.mu.Lock()
	conns := make([]*conn, 0, len(m.conns))
	for c := range m.conns {
		conns = append(conns, c)
	}
	m.mu.Unlock()
	for _, c := range conns {
		c.ws.Close(websocket.StatusGoingAway, "dropped")
	}
}

func anySlice(v any) []any { s, _ := v.([]any); return s }

// attachImage stages image bytes "on the Hermes machine" and answers its path.
func (m *Mock) attachImage(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "session_id", "profile", "content_base64", "data", "filename", "ext"); err != nil {
		return nil, err
	}
	name, data := str(p, "filename"), str(p, "content_base64")
	if data == "" || name == "" {
		return nil, invalidParams("content_base64", "filename")
	}
	mime := "image/png"
	if strings.HasSuffix(strings.ToLower(name), ".jpg") || strings.HasSuffix(strings.ToLower(name), ".jpeg") {
		mime = "image/jpeg"
	}
	path := "/home/mock/.hermes/cache/images/" + randomID()[:8] + "-" + name
	m.mu.Lock()
	m.files[path] = "data:" + mime + ";base64," + data
	m.mu.Unlock()
	return map[string]any{"attached": true, "name": name, "path": path, "mime": mime}, nil
}

// attachFile stages a file into the session's workspace and answers the @file: reference.
func (m *Mock) attachFile(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "session_id", "profile", "path", "data_url", "name", "staged_upload"); err != nil {
		return nil, err
	}
	name, data := str(p, "name"), str(p, "data_url")
	if !strings.HasPrefix(data, "data:") || name == "" {
		return nil, invalidParams("data_url", "name")
	}
	path := "/home/mock/.hermes/attachments/" + name
	m.mu.Lock()
	m.files[path] = data
	m.mu.Unlock()
	return map[string]any{"attached": true, "name": name, "path": path, "ref_path": path, "ref_text": "@file:" + path, "uploaded": true}, nil
}

func refusal(reason string) *rpcError {
	return &rpcError{Code: 4001, Message: reason, Data: map[string]any{"reason": reason}}
}

// mutate applies session.mutate with the real gateway's payload rules and revision fence.
func (m *Mock) mutate(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "session_id", "request_id", "expected_revision", "expected_generation", "operation", "payload"); err != nil {
		return nil, err
	}
	payload, _ := p["payload"].(map[string]any)
	op := str(p, "operation")
	valid := false
	switch op {
	case "rename":
		_, ok := payload["title"].(string)
		valid = ok && len(payload) == 1
	case "archive":
		_, ok := payload["archived"].(bool)
		valid = ok && len(payload) == 1
	case "delete":
		valid = len(payload) == 0
	case "workspace":
		valid = str(payload, "cwd") != "" && len(payload) == 1
	case "model":
		valid = str(payload, "model") != ""
	case "reasoning":
		valid = str(payload, "effort") != "" && len(payload) == 1
	}
	if !valid || str(p, "request_id") == "" {
		return nil, invalidParams("payload")
	}
	metadata := op == "rename" || op == "archive"
	if _, fenced := p["expected_generation"]; !metadata && !fenced {
		return nil, invalidParams("expected_generation")
	}
	m.mu.Lock()
	s, ok := m.sessions[str(p, "session_id")]
	if !ok {
		m.mu.Unlock()
		return nil, &rpcError{Code: 4004, Message: "not_found", Data: map[string]any{"reason": "not_found"}}
	}
	if rev, _ := p["expected_revision"].(float64); int(rev) != s.revision {
		m.mu.Unlock()
		return nil, refusal("revision_conflict")
	}
	s.revision++
	switch op {
	case "rename":
		s.title = str(payload, "title")
	case "archive":
		s.archived = payload["archived"].(bool)
	case "delete":
		delete(m.sessions, s.id)
	case "workspace":
		s.cwd = str(payload, "cwd")
	case "model":
		s.model, s.provider = str(payload, "model"), str(payload, "provider")
	case "reasoning":
		s.reasoning = str(payload, "effort")
	}
	rev := s.revision
	m.mu.Unlock()
	m.broadcast("sessions.changed", map[string]any{})
	return map[string]any{"session_id": s.id, "operation": op, "revision": rev}, nil
}

const noProject = "__no_project__"

// projectOf is the project whose folder holds cwd, or nil (Hermes' Inbox, "Home").
func (m *Mock) projectOf(cwd string) *project {
	for _, pr := range m.projects {
		if cwd != "" && (cwd == pr.Path || strings.HasPrefix(cwd, pr.Path+"/")) {
			return pr
		}
	}
	return nil
}

func (s *session) row() map[string]any {
	return map[string]any{
		"id": s.id, "title": s.title, "source": s.source, "cwd": s.cwd, "archived": s.archived,
		"started_at": s.started, "last_active": s.lastActive, "message_count": len(s.messages),
		"is_active": s.running, "model": s.model,
	}
}

// node renders a project (nil = the no-project node) the way projects.tree does.
func (m *Mock) node(pr *project, withSessions bool) map[string]any {
	id, label, path := noProject, "Home", any(nil)
	if pr != nil {
		id, label, path = pr.ID, pr.Name, pr.Path
	}
	var rows []map[string]any
	var ids []string
	for _, s := range m.sessions {
		if m.projectOf(s.cwd) == pr {
			rows = append(rows, s.row())
			ids = append(ids, s.id)
		}
	}
	n := map[string]any{"id": id, "label": label, "path": path, "isNoProject": pr == nil, "sessionCount": len(rows), "sessionIds": ids}
	if withSessions {
		n["repos"] = []map[string]any{{"id": id, "label": label, "path": path,
			"groups": []map[string]any{{"id": id, "label": label, "path": path, "sessions": rows}}}}
	}
	return n
}

func (m *Mock) tree(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "preview_limit", "session_limit"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	nodes := []map[string]any{m.node(nil, false)}
	for _, pr := range m.projects {
		if !pr.Archived {
			nodes = append(nodes, m.node(pr, false))
		}
	}
	return map[string]any{"projects": nodes, "active_id": nil}, nil
}

func (m *Mock) projectSessions(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "project_id", "session_limit"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	id := str(p, "project_id")
	if id == noProject {
		return map[string]any{"project": m.node(nil, true)}, nil
	}
	for _, pr := range m.projects {
		if pr.ID == id {
			return map[string]any{"project": m.node(pr, true)}, nil
		}
	}
	return map[string]any{"project": nil}, nil
}

func (pr *project) info() map[string]any {
	return map[string]any{"id": pr.ID, "slug": pr.Slug, "name": pr.Name, "primary_path": pr.Path,
		"archived": pr.Archived, "created_at": pr.Created, "folders": []map[string]any{{"path": pr.Path}}}
}

func (m *Mock) listProjects(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	list := []map[string]any{}
	for _, pr := range m.projects {
		list = append(list, pr.info())
	}
	return map[string]any{"projects": list, "active_id": nil}, nil
}

func (m *Mock) createProject(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "name", "folders", "slug", "primary_path", "description", "icon", "color", "board_slug", "use"); err != nil {
		return nil, err
	}
	name, path := strings.TrimSpace(str(p, "name")), str(p, "primary_path")
	if path == "" {
		if f, _ := p["folders"].([]any); len(f) > 0 {
			path, _ = f[0].(string)
		}
	}
	// Hermes expands ~ to the gateway user's home.
	if rest, ok := strings.CutPrefix(path, "~"); ok {
		path = "/home/mock" + rest
	}
	path = strings.TrimSuffix(path, "/")
	if name == "" || !strings.HasPrefix(path, "/") {
		return nil, invalidParams("name", "primary_path")
	}
	m.mu.Lock()
	for _, pr := range m.projects {
		if pr.Path == path {
			m.mu.Unlock()
			return nil, &rpcError{Code: 5063, Message: "a project already uses that folder"}
		}
	}
	pr := &project{ID: "proj-" + randomID()[:8], Slug: strings.ToLower(strings.ReplaceAll(name, " ", "-")), Name: name, Path: path, Created: time.Now().Unix()}
	m.projects = append(m.projects, pr)
	m.mu.Unlock()
	m.broadcast("projects.changed", map[string]any{})
	return map[string]any{"project": pr.info()}, nil
}

func (m *Mock) findProject(id string) *project {
	for _, pr := range m.projects {
		if pr.ID == id {
			return pr
		}
	}
	return nil
}

func (m *Mock) updateProject(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "id", "name", "description", "icon", "color", "board_slug"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	pr := m.findProject(str(p, "id"))
	if pr == nil {
		m.mu.Unlock()
		return nil, &rpcError{Code: 5062, Message: "no such project"}
	}
	if name := strings.TrimSpace(str(p, "name")); name != "" {
		pr.Name = name
	}
	info := pr.info()
	m.mu.Unlock()
	m.broadcast("projects.changed", map[string]any{})
	return map[string]any{"project": info}, nil
}

func (m *Mock) archiveProject(p map[string]any) (any, *rpcError) {
	if err := allowed(p, "profile", "id", "restore"); err != nil {
		return nil, err
	}
	m.mu.Lock()
	pr := m.findProject(str(p, "id"))
	if pr == nil {
		m.mu.Unlock()
		return nil, &rpcError{Code: 5062, Message: "no such project"}
	}
	pr.Archived = p["restore"] != true
	m.mu.Unlock()
	m.broadcast("projects.changed", map[string]any{})
	return m.listProjects(map[string]any{})
}

func (m *Mock) emit(s *session, admission, typ string, payload map[string]any) {
	time.Sleep(m.opts.Delay)
	m.mu.Lock()
	s.seq++
	frame := event(typ, s.id, payload, map[string]any{
		"seq": s.seq, "replay_epoch": s.replayEpoch, "execution_generation": s.generation,
		"admission_id": admission, "authority_epoch": 1,
	})
	s.events = append(s.events, frame["params"].(map[string]any))
	if len(s.events) > replayRing {
		s.events = s.events[len(s.events)-replayRing:]
	}
	subs := make([]*conn, 0, len(s.subs))
	for c := range s.subs {
		subs = append(subs, c)
	}
	m.mu.Unlock()
	for _, c := range subs {
		c.send(frame)
	}
}

func event(typ, sessionID string, payload map[string]any, stamp map[string]any) map[string]any {
	params := map[string]any{"type": typ, "session_id": sessionID, "payload": payload}
	for k, v := range stamp {
		params[k] = v
	}
	return map[string]any{"jsonrpc": "2.0", "method": "event", "params": params}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func randomID() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		panic(errors.New("crypto/rand failed"))
	}
	return hex.EncodeToString(b)
}
