// mockhermes runs a fake Hermes gateway for developing hermes-better-ui without a real Hermes.
// Point hermes-better-ui at it with HERMES_HOME=<the -home directory>.
package main

import (
	"flag"
	"hermes-better-ui/internal/mockhermes"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"time"
)

func main() {
	home := flag.String("home", ".mockhermes", "directory for the control socket (use as HERMES_HOME)")
	delay := flag.Duration("delay", 40*time.Millisecond, "pause between streamed frames")
	seed := flag.Bool("seed", true, "preload a demo session with markdown reasoning and tool calls")
	flag.Parse()

	abs, err := filepath.Abs(*home)
	if err == nil {
		err = os.MkdirAll(abs, 0o700)
	}
	if err != nil {
		slog.Error("preparing home", "err", err)
		os.Exit(1)
	}
	m, err := mockhermes.Start(mockhermes.Options{Home: abs, Delay: *delay, Seed: *seed})
	if err != nil {
		slog.Error("starting mock", "err", err)
		os.Exit(1)
	}
	defer m.Close()
	slog.Info("mock hermes running", "HERMES_HOME", abs, "api_origin", m.Origin())

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt)
	<-stop
}
