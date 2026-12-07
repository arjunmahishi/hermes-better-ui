// hermes-better-ui: a small, fast chat UI for a Hermes agent running on this machine.
package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"

	"hermes-better-ui/internal/hermes"
	"hermes-better-ui/internal/server"
	"hermes-better-ui/web"
)

func main() {
	home := os.Getenv("HERMES_HOME")
	if home == "" {
		dir, err := os.UserHomeDir()
		if err != nil {
			slog.Error("finding home directory", "err", err)
			os.Exit(1)
		}
		home = filepath.Join(dir, ".hermes")
	}
	addr := os.Getenv("HERMES_UI_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8765"
	}

	ctl := hermes.Control{Home: home}
	if ep, err := ctl.Identify(context.Background()); err != nil {
		slog.Warn("hermes gateway not reachable yet; will retry per request", "home", home, "err", err)
	} else {
		slog.Info("hermes gateway", "origin", ep.APIOrigin, "profile", ep.ProfileID)
	}

	slog.Info("hermes-better-ui listening", "addr", addr)
	if err := http.ListenAndServe(addr, server.New(ctl, web.Dist())); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
