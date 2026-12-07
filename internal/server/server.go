// Package server is hermes-better-ui's HTTP surface: the embedded UI, plus /api/* passed through to the
// local Hermes gateway with a fresh one-use ticket on every request and socket.
package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"hermes-better-ui/internal/hermes"
	"io/fs"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const (
	gatewayProtocol = "hermes-gateway-v1"
	ticketProtocol  = "hermes-gateway-ticket."
	ticketHeader    = "X-Hermes-Gateway-Ticket"
	// Large enough for a session.resume with a long transcript.
	frameLimit = 64 << 20
)

var basePath = regexp.MustCompile(`^/([a-zA-Z0-9_-]+/)*$`)

// New returns the handler for the UI in ui and the Hermes home behind ctl.
func New(ctl hermes.Control, ui fs.FS, base string) (http.Handler, error) {
	if base == "" {
		base = "/"
	}
	if !basePath.MatchString(base) {
		return nil, fmt.Errorf("invalid HERMES_UI_BASE %q: want a path like / or /chat/", base)
	}
	index, err := fs.ReadFile(ui, "index.html")
	if err != nil {
		return nil, fmt.Errorf("read UI index: %w", err)
	}
	index = bytes.Replace(index, []byte(`<base href="/"`), []byte(`<base href="`+base+`"`), 1)
	categories := newCategoryStore(ctl.Home)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ui/categories", categories.serveHTTP)
	mux.HandleFunc("/api/ws", func(w http.ResponseWriter, r *http.Request) { bridgeSocket(ctl, w, r) })
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { proxyHTTP(ctl, w, r) })
	mux.Handle("/", spa(ui, index))
	if base == "/" {
		return mux, nil
	}
	mounted := http.NewServeMux()
	mounted.Handle(base, http.StripPrefix(strings.TrimSuffix(base, "/"), mux))
	return mounted, nil
}

func proxyHTTP(ctl hermes.Control, w http.ResponseWriter, r *http.Request) {
	ticket, ep, err := ctl.Ticket(r.Context(), hermes.PurposeHTTP)
	if err != nil {
		slog.Error("hermes ticket", "err", err)
		http.Error(w, "hermes unavailable: "+err.Error(), http.StatusBadGateway)
		return
	}
	target, err := url.Parse(ep.APIOrigin)
	if err != nil {
		http.Error(w, "hermes api origin: "+err.Error(), http.StatusBadGateway)
		return
	}
	(&httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			// The ticket is the only credential Hermes sees; nothing from the browser's side
			// (Cloudflare cookies, Origin) is forwarded.
			for _, h := range []string{"Cookie", "Authorization", "Origin", "Referer"} {
				pr.Out.Header.Del(h)
			}
			pr.Out.Header.Set(ticketHeader, ticket)
		},
		FlushInterval: -1, // stream responses (SSE, downloads) as they arrive
	}).ServeHTTP(w, r)
}

func bridgeSocket(ctl hermes.Control, w http.ResponseWriter, r *http.Request) {
	browser, err := websocket.Accept(w, r, nil)
	if err != nil {
		return // Accept already wrote the HTTP error
	}
	browser.SetReadLimit(frameLimit)
	ctx := r.Context()

	ticket, ep, err := ctl.Ticket(ctx, hermes.PurposeInteractive)
	if err != nil {
		slog.Error("hermes ticket", "err", err)
		browser.Close(websocket.StatusTryAgainLater, truncate("hermes unavailable: "+err.Error()))
		return
	}
	upstreamURL := "ws" + strings.TrimPrefix(ep.APIOrigin, "http") + "/api/ws"
	if r.URL.RawQuery != "" {
		upstreamURL += "?" + r.URL.RawQuery
	}
	dialCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	upstream, _, err := websocket.Dial(dialCtx, upstreamURL, &websocket.DialOptions{
		Subprotocols: []string{gatewayProtocol, ticketProtocol + ticket},
	})
	cancel()
	if err != nil {
		slog.Error("hermes socket dial", "err", err)
		browser.Close(websocket.StatusTryAgainLater, truncate("hermes socket: "+err.Error()))
		return
	}
	upstream.SetReadLimit(frameLimit)

	ctx, stop := context.WithCancel(ctx)
	defer stop()
	errc := make(chan error, 2)
	go func() { errc <- pipe(ctx, upstream, browser) }()
	go func() { errc <- pipe(ctx, browser, upstream) }()
	err = <-errc
	stop()

	// Pass the closing side's status on to the other side.
	status, reason := websocket.StatusNormalClosure, ""
	var ce websocket.CloseError
	if errors.As(err, &ce) {
		status, reason = ce.Code, ce.Reason
	}
	upstream.Close(status, reason)
	browser.Close(status, reason)
}

// pipe copies frames from src to dst until either side fails.
func pipe(ctx context.Context, dst, src *websocket.Conn) error {
	for {
		typ, b, err := src.Read(ctx)
		if err != nil {
			return err
		}
		if err := dst.Write(ctx, typ, b); err != nil {
			return err
		}
	}
}

// Close reasons are capped at 123 bytes by the WebSocket spec.
func truncate(s string) string {
	if len(s) > 123 {
		return s[:123]
	}
	return s
}

// spa serves the built UI; unknown paths get index.html so client-side routes load.
func spa(ui fs.FS, index []byte) http.Handler {
	files := http.FileServerFS(ui)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p != "" {
			if _, err := fs.Stat(ui, p); err == nil {
				if strings.HasPrefix(p, "assets/") { // content-hashed by Vite
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(index))
	})
}
